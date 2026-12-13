import { courierStatusLabel } from "@/lib/courier";
import { downloadCsv } from "@/lib/csv";
import { exchangeOf } from "@/lib/exchange";
import { DELIVERY_STATUSES, itemName } from "@/lib/orders";
import type { Sale } from "@/lib/types";
import { formatNepal } from "@/lib/nepalTime";

/** Downloads orders as a CSV that opens in Excel or Google Sheets (Settings → Backup). */
export function exportOrdersCsv(sales: Sale[], filename: string) {
  downloadCsv(
    filename,
    ["Date", "Order ID", "Source", "Customer ID", "Customer", "Phone", "Address", "Items", "Total", "COD Amount", "Delivery Amount", "Delivery Status", "Payment Status", "Upaya Tracking Code", "Upaya Status"],
    sales.map(s => {
      const swap = exchangeOf(s);
      return [
        formatNepal(s.createdAt),
        s.invoiceNumber,
        swap ? `${s.source} · exchange for ${swap.ofInvoice}` : s.source,
        s.customer?.code,
        s.customerName,
        [s.customerPhone, s.customerAltPhone].filter(Boolean).join(" / "),
        s.customerAddress,
        s.items.map(item => `${item.quantity} x ${itemName(item)}`).join("; "),
        s.totalAmount,
        s.codAmount,
        s.deliveryAmount,
        DELIVERY_STATUSES.find(d => d.value === s.deliveryStatus)?.label ?? s.deliveryStatus,
        s.paymentStatus,
        s.courierTrackingCode,
        s.courierStatus ? courierStatusLabel(s.courierStatus) : "",
      ];
    }),
  );
}
