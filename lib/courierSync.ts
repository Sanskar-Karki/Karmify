import "server-only";

import { DeliveryStatus, PaymentMethod, PaymentStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { courierStillOpen, deliveryStatusFor, readCommentTimes, upayaTime, withCommentTimes, type CourierComment } from "@/lib/courier";
import { trackOrder } from "@/lib/upaya";
import { logActivity, notify } from "@/lib/actions/helpers";
import { exchangeOf } from "@/lib/exchange";
import { receiveExchangeItems } from "@/lib/exchangeReceive";
import { openExchangeUnits, returnOrderLines } from "@/lib/stockOut";

// Only one store may use the Upaya account, because anyone who signs up to
// Karmify gets a store of their own. With no store named, nobody can ship.
export const courierEnabledFor = (storeId: string) =>
  Boolean(process.env.UPAYA_API_KEY) && process.env.UPAYA_STORE_ID === storeId;

export const shipmentFields = {
  id: true, courierTrackingCode: true, courierStatus: true, deliveryStatus: true, paymentMethod: true,
  courierComment: true, courierCommentBy: true, courierCommentTimes: true,
  storeId: true, exchange: true,
} as const;

type Shipment = {
  id: string;
  courierTrackingCode: string | null;
  courierStatus: string | null;
  deliveryStatus: DeliveryStatus;
  paymentMethod: PaymentMethod;
  courierComment?: string | null;
  courierCommentBy?: string | null;
  courierCommentTimes?: string | null;
  storeId?: string;
  exchange?: unknown;
};

/** What the Upaya list shows for a comment's writer. */
export const commentWriter = (comment: CourierComment) => (comment.fromUs ? "You" : comment.by ?? "Rider");

/**
 * Keeps the newest comment on the order, so the Upaya list can show it without
 * asking Upaya about every row. Saved even for finished parcels: people still
 * talk about a returned one. Returns whether it changed.
 */
export async function saveLatestComment(sale: Shipment, trackingCode: string, latest: CourierComment | undefined) {
  const comment = latest?.text ?? null;
  const by = latest ? commentWriter(latest) : null;
  if (comment === (sale.courierComment ?? null) && by === (sale.courierCommentBy ?? null)) return false;
  // Upaya sometimes leaves comments out of a reply; don't wipe a saved one for that.
  if (comment === null) return false;
  const { count } = await db.sale.updateMany({
    where: { id: sale.id, courierTrackingCode: trackingCode },
    data: { courierComment: comment, courierCommentBy: by },
  });
  return count > 0;
}

/**
 * Saves a status read from Upaya, applying the app's rule that COD orders are
 * paid exactly when delivered. Finished shipments are never reopened, which
 * also makes a slow, out-of-date read harmless. A parcel returned to us puts its
 * items back in stock. Returns whether anything changed.
 */
export async function applyCourierStatus(sale: Shipment, trackingCode: string, status: string) {
  const delivery = deliveryStatusFor(status);
  const deliveryChanged = delivery !== null && delivery !== sale.deliveryStatus;
  // An Upaya exchange is delivered first, then the rider brings the old items back,
  // so "returned to vendor" is its finish: the customer paid. On the way back it keeps
  // the payment it has; an ordinary order coming back was never paid for.
  const swap = exchangeOf(sale);
  const paymentStatus = !deliveryChanged || sale.paymentMethod !== PaymentMethod.COD ? undefined
    : delivery === DeliveryStatus.DELIVERED || (swap && delivery === DeliveryStatus.RETURNED) ? PaymentStatus.PAID
      : swap ? undefined
        : PaymentStatus.UNPAID;

  const { count } = await db.sale.updateMany({
    where: { id: sale.id, courierTrackingCode: trackingCode, ...courierStillOpen },
    data: {
      courierStatus: status,
      courierCheckedAt: new Date(),
      ...(deliveryChanged && { deliveryStatus: delivery }),
      ...(paymentStatus && { paymentStatus }),
    },
  });
  // "Returned to vendor" is final, so this runs once per parcel: the update above
  // only goes through while the shipment is still open.
  if (count > 0 && delivery === DeliveryStatus.RETURNED && sale.storeId) {
    if (!swap) await restockReturnedOrder(sale.storeId, sale.id);
    else if (!swap.receivedAt) await receiveReturnedExchange(sale.storeId, sale.id);
  }
  return count > 0 && sale.courierStatus !== status;
}

export const ORDER_BACK_NOTIFICATION = "Returned order back in stock";

/**
 * Upaya returned an ordinary order's parcel to us: whatever of it is still out
 * goes back into stock, to its exact size/colour, as if staff had used Return.
 * Units already returned by hand, or coming back in an open exchange, are left
 * alone, and nothing goes back that the order never took. If it can't be done,
 * staff are told to do it by hand.
 */
async function restockReturnedOrder(storeId: string, saleId: string) {
  try {
    const result = await db.$transaction(async (tx) => {
      const sale = await tx.sale.findFirst({
        where: { id: saleId, storeId },
        select: {
          id: true, invoiceNumber: true, warehouseId: true,
          items: { select: { id: true, productId: true, variantId: true, quantity: true, returnedQty: true, variant: true, product: { select: { name: true } } } },
        },
      });
      if (!sale) return null;
      const held = await openExchangeUnits(tx, storeId, sale.id);
      const lines = sale.items
        .map(item => ({ itemId: item.id, quantity: Math.max(0, item.quantity - item.returnedQty - (held.get(item.id) ?? 0)) }))
        .filter(line => line.quantity > 0);
      if (lines.length === 0) return null; // all back already
      const back = await returnOrderLines(tx, {
        storeId,
        userId: null,
        sale,
        lines,
        notes: `Returned from order ${sale.invoiceNumber} (Upaya returned the parcel)`,
        held,
      });
      return { invoiceNumber: sale.invoiceNumber, ...back };
    }, { timeout: 20_000, maxWait: 10_000 });
    if (!result) return;
    const what = result.parts.join(", ");
    await logActivity({ storeId }, "Order Returned", `Upaya returned ${result.invoiceNumber}; back in stock: ${what}.`.slice(0, 1000));
    await notify(storeId, ORDER_BACK_NOTIFICATION, `Upaya returned ${result.invoiceNumber}. Put back in stock: ${what}. Check the parcel matches.`.slice(0, 1000), "info");
  } catch (err) {
    console.error("[courier] could not restock returned order", saleId, err);
    const sale = await db.sale.findUnique({ where: { id: saleId }, select: { invoiceNumber: true } }).catch(() => null);
    await notify(storeId, "Returned order: put items back", `Upaya returned ${sale?.invoiceNumber ?? "an order"}, but its items couldn't be put back in stock automatically. Open the order and use Return to put them back.`, "warning");
  }
}

export const EXCHANGE_BACK_NOTIFICATION = "Exchange items back in stock";

/**
 * Upaya returned an exchange parcel to us: the old items are back, so they go into
 * stock and the exchange is marked received, as if staff had ticked it. If that
 * can't be done (the original order was deleted, say), staff are told to do it by hand.
 */
async function receiveReturnedExchange(storeId: string, saleId: string) {
  try {
    const result = await db.$transaction(
      tx => receiveExchangeItems(tx, { storeId, userId: null, saleId }),
      { timeout: 20_000, maxWait: 10_000 },
    );
    const what = result.parts.join(", ");
    await logActivity({ storeId }, "Exchange Items Received", `Upaya returned exchange ${result.invoiceNumber} (order ${result.ofInvoice}); old items back in stock: ${what}.`.slice(0, 1000));
    await notify(storeId, EXCHANGE_BACK_NOTIFICATION, `Upaya returned exchange ${result.invoiceNumber}. Put back in stock: ${what}. Check the parcel matches.`.slice(0, 1000), "info");
  } catch (err) {
    console.error("[exchange] could not receive returned exchange", saleId, err);
    const sale = await db.sale.findUnique({ where: { id: saleId }, select: { invoiceNumber: true } }).catch(() => null);
    await notify(storeId, "Exchange back: tick it received", `Upaya returned exchange ${sale?.invoiceNumber ?? "an order"}, but its old items couldn't be put back in stock automatically. Open the order and tick the old items received.`, "warning");
  }
}

/** Reads one shipment's real status from Upaya and saves it. */
export async function syncShipment(sale: Shipment) {
  const trackingCode = sale.courierTrackingCode;
  if (!trackingCode) throw new Error("This order has no tracking code.");
  const tracking = await trackOrder(trackingCode);
  const statusChanged = tracking.status ? await applyCourierStatus(sale, trackingCode, tracking.status) : false;
  const commentChanged = await saveLatestComment(sale, trackingCode, tracking.comments[0]);
  tracking.comments = withCommentTimes(tracking.comments, readCommentTimes(sale.courierCommentTimes));
  return { tracking, changed: statusChanged || commentChanged };
}

/**
 * Handles a webhook. Webhooks are unsigned and can arrive out of order, so the
 * event only says which shipment to look at; the status comes from Upaya itself.
 */
export async function syncShipmentByTrackingCode(trackingCode: string) {
  const storeId = process.env.UPAYA_STORE_ID;
  if (!storeId) return;
  const sale = await db.sale.findFirst({
    where: { storeId, courierTrackingCode: trackingCode },
    select: shipmentFields,
  });
  if (sale) await syncShipment(sale);
}

export const COURIER_COMMENT_NOTIFICATION = "Upaya comment on an order";

/** Keeps when a comment was made (the newest 100), since Upaya's tracking leaves times out. */
export async function keepCommentTime(saleId: string, entry: { t: string; us: boolean; at: string }) {
  const sale = await db.sale.findUnique({ where: { id: saleId }, select: { courierCommentTimes: true } });
  if (!sale) return;
  const times = readCommentTimes(sale.courierCommentTimes);
  if (times.some(e => e.t === entry.t && e.us === entry.us && e.at === entry.at)) return; // a repeated webhook
  await db.sale.update({ where: { id: saleId }, data: { courierCommentTimes: JSON.stringify([...times, entry].slice(-100)) } });
}

/**
 * Handles a comment webhook: a note from Upaya's team or the rider ("customer
 * not reachable"). Like status webhooks it's unsigned, so it only counts once
 * the same words show up in Upaya's own record of the parcel. Comments we sent
 * ourselves come back too and are skipped.
 */
export async function noteCourierComment(trackingCode: string, comment: string, by: string | null, commentedAt: string | null = null) {
  const storeId = process.env.UPAYA_STORE_ID;
  // Our own comments come back too: their time was kept when they were sent.
  if (!storeId || by === "Client") return;
  const sale = await db.sale.findFirst({
    where: { storeId, courierTrackingCode: trackingCode },
    select: { ...shipmentFields, invoiceNumber: true, customerName: true },
  });
  if (!sale) return;

  const { tracking } = await syncShipment(sale);
  const said = comment.trim();
  const confirmed = tracking.comments.some(c => !c.fromUs && c.text === said);
  if (!confirmed) return;

  await keepCommentTime(sale.id, { t: said, us: false, at: upayaTime(commentedAt) ?? new Date().toISOString() });
  const who = by?.trim() || "Upaya";
  const text = said.length > 300 ? `${said.slice(0, 299)}…` : said;
  await notify(storeId, COURIER_COMMENT_NOTIFICATION, `${who} on ${sale.invoiceNumber}${sale.customerName ? ` (${sale.customerName})` : ""}: ${text}`, "info");
}
