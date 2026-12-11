"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireTenant } from "@/lib/tenant";
import { logActivity } from "@/lib/actions/helpers";
import { guarded } from "@/lib/actions/result";
import { receiveExchangeItems } from "@/lib/exchangeReceive";

// Exchange orders are created by the POS (createSale with `exchangeOf`); see
// lib/exchange.ts. This is the other half: the old items arriving back. An
// Upaya exchange is also received on its own when Upaya returns the parcel to
// us (lib/courierSync.ts).

/**
 * Staff have the old items of an exchange in hand: they go back in stock, to
 * their exact size/colour, and count as returned on the original order. The
 * original order keeps its status and payment (it was a sale; only the items
 * were swapped). Once only.
 */
export async function markExchangeReceived(saleId: string) {
  return guarded("Could not mark the old items received.", async () => {
    const tenant = await requireTenant();
    const storeId = tenant.storeId;

    const result = await db.$transaction(
      tx => receiveExchangeItems(tx, { storeId, userId: tenant.userId, saleId }),
      { timeout: 20_000, maxWait: 10_000 },
    );

    await logActivity(
      tenant,
      "Exchange Items Received",
      `Old items back from exchange ${result.invoiceNumber} (order ${result.ofInvoice}): ${result.parts.join(", ")}.`.slice(0, 1000),
    );
    revalidatePath("/customers");
    revalidatePath("/inventory");
    revalidatePath("/products");
    return { invoiceNumber: result.invoiceNumber, units: result.units, restocked: result.restocked };
  });
}
