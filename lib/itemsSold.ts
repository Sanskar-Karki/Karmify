// The dashboard's "Items sold": each product's pieces sold in a period, split
// into online (sent out: delivery, Yango and website orders) and shop (bought
// in the studio), best sellers first, with the period's orders and revenue.
// Plain data, so the page and tests can share it.

import { channelOf } from "@/lib/analytics";
import { countsAsSale, isRealOrder, saleRevenue } from "@/lib/orders";
import { nepalDayStart, nepalStartOfDay } from "@/lib/nepalTime";

export type SoldSale = {
  createdAt: string | Date;
  source: string;
  kind?: string | null;
  deliveryStatus?: string | null;
  exchange?: unknown;
  courierTrackingCode: string | null;
  customerAddress: string | null;
  deliveryAmount: number;
  deliveryVia?: string | null;
  totalAmount: number;
  items: { productId: string; quantity: number; unitPrice: number; product: { name: string } }[];
};

export type SoldItem = {
  productId: string;
  name: string;
  /** Pieces sent out: delivery (Upaya or other), Yango and website orders. */
  online: number;
  /** Pieces bought in the studio: walk-ins paid at the till and handed over (Analytics' "In store"). */
  shop: number;
  pieces: number;
  /** What those pieces sold for: price times pieces, before any order discount. */
  value: number;
};

/** The periods the card offers. "3days" etc. count today, as the Sales chart's 7 and 30 days do. */
export type SoldPeriod = "today" | "yesterday" | "3days" | "7days" | "30days" | "custom";

/** First and last day picked on the calendar, as Nepal "YYYY-MM-DD" keys. */
export type PickedDays = { start: string; end: string };

/**
 * A period as [start, end) instants cut at Nepal midnights, whatever the
 * device's clock zone. Custom runs from the first picked day to the end of the
 * last; without picked days it falls back to today.
 */
export function soldPeriodRange(period: SoldPeriod, picked?: PickedDays | null, now: Date = new Date()) {
  const day = (offset: number) => nepalStartOfDay(now, offset);
  if (period === "custom" && picked) {
    return { start: nepalDayStart(picked.start), end: nepalStartOfDay(nepalDayStart(picked.end), 1) };
  }
  if (period === "yesterday") return { start: day(-1), end: day(0) };
  const days = period === "3days" ? 3 : period === "7days" ? 7 : period === "30days" ? 30 : 1;
  return { start: day(1 - days), end: day(1) };
}

/**
 * Pieces sold per product in [start, end). Cancelled, PR and returned orders
 * are left out. An exchange's money counts but its piece doesn't, since it only
 * replaces one coming back. So `orders` and `revenue` are what "Orders today" and
 * "Sales today" show for today.
 */
export function itemsSold(sales: SoldSale[], range: { start: Date; end: Date }) {
  const from = range.start.getTime(), to = range.end.getTime();
  const byProduct = new Map<string, SoldItem>();
  let orders = 0, revenue = 0;
  for (const sale of sales) {
    const t = new Date(sale.createdAt).getTime();
    if (!countsAsSale(sale) || t < from || t >= to) continue;
    revenue += saleRevenue(sale);
    // Exchanges add money but not pieces or orders; returned orders weren't sold at all.
    if (!isRealOrder(sale)) continue;
    orders += 1;
    const inShop = channelOf(sale) === "store";
    for (const item of sale.items) {
      const row = byProduct.get(item.productId)
        ?? { productId: item.productId, name: item.product.name, online: 0, shop: 0, pieces: 0, value: 0 };
      if (inShop) row.shop += item.quantity;
      else row.online += item.quantity;
      row.pieces += item.quantity;
      row.value += item.quantity * item.unitPrice;
      byProduct.set(item.productId, row);
    }
  }
  const items = [...byProduct.values()]
    .filter(row => row.pieces > 0)
    .sort((a, b) => b.pieces - a.pieces || b.value - a.value || a.name.localeCompare(b.name));
  return { items, pieces: items.reduce((sum, row) => sum + row.pieces, 0), orders, revenue };
}
