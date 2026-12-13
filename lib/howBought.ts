// How a customer bought an order (shop, delivery, Yango, website, PR) and how they
// paid (cash, QR, eSewa, mobile banking, a split, or cash on delivery), in words
// for the customer page. Shared by pages, so no server-only imports.

import { instantCourierLabel } from "@/lib/orders";
import { PAY_VIA_LABEL, paymentPartsLabel, readPayments, type PayVia } from "@/lib/payments";

type OrderLike = {
  source?: string | null;
  kind?: string | null;
  deliveryVia?: string | null;
  courierTrackingCode?: string | null;
  courierStatus?: string | null;
  customerAddress?: string | null;
  deliveryAmount?: number | null;
  paymentMethod?: string | null;
  payments?: unknown;
};

export type BuyChannel = "walkin" | "upaya" | "yango" | "delivery" | "website";

export const BUY_CHANNEL_LABEL: Record<BuyChannel, string> = {
  walkin: "Walk-in at the shop",
  upaya: "Delivery with Upaya",
  yango: "Delivery with Yango",
  delivery: "Delivery (not booked yet)",
  website: "Website order",
};

/** Booked with Upaya and not cancelled there. */
const withUpaya = (sale: OrderLike) => Boolean(sale.courierTrackingCode) && sale.courierStatus !== "cancelled";

/** Where the order came from and how it reached the customer. */
export function buyChannel(sale: OrderLike): BuyChannel {
  if (sale.source === "website") return "website";
  if (sale.deliveryVia === "self") return "delivery";
  if (sale.deliveryVia) return "yango";
  if (withUpaya(sale)) return "upaya";
  if (!sale.customerAddress?.trim() && !((sale.deliveryAmount ?? 0) > 0)) return "walkin";
  return "delivery";
}

/** "Website order · Upaya", "Delivery with Yango", "Walk-in at the shop" … */
export function buyChannelLabel(sale: OrderLike) {
  const channel = buyChannel(sale);
  if (channel === "website") {
    const via = sale.deliveryVia ? instantCourierLabel(sale.deliveryVia) : withUpaya(sale) ? "Upaya" : null;
    return via ? `Website order · sent with ${via}` : BUY_CHANNEL_LABEL.website;
  }
  if (channel === "yango") return `Delivery with ${instantCourierLabel(sale.deliveryVia) ?? "a ride app"}`;
  if (sale.deliveryVia === "self") return "Self delivery";
  return BUY_CHANNEL_LABEL[channel];
}

export type PayWay = PayVia | "qr" | "cod" | "free";

export const PAY_WAY_LABEL: Record<PayWay, string> = {
  ...PAY_VIA_LABEL,
  qr: "QR",
  cod: "Cash on delivery",
  free: "Free (PR)",
};

/** Each way money came in for the order (a split counts both). */
export function payWays(sale: OrderLike): PayWay[] {
  if (sale.kind === "pr") return ["free"];
  if (sale.paymentMethod === "COD") return ["cod"];
  const parts = readPayments(sale.payments);
  if (parts) return parts.map(p => p.via);
  return [sale.paymentMethod === "CASH" ? "cash" : "qr"];
}

/** "Cash", "eSewa", "Cash Rs 2,000 + eSewa Rs 2,000", "QR", "Cash on delivery", "Free (PR)". */
export function payLabel(sale: OrderLike) {
  if (sale.kind === "pr") return PAY_WAY_LABEL.free;
  if (sale.paymentMethod === "COD") return PAY_WAY_LABEL.cod;
  return paymentPartsLabel(sale.payments) ?? (sale.paymentMethod === "CASH" ? "Cash" : "QR");
}
