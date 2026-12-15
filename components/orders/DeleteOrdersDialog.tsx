"use client";

import React, { useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { deleteSales } from "@/app/actions";
import { mutate } from "@/lib/mutate";
import { customerKey, DELIVERY_STATUSES, DELIVERY_STYLES } from "@/lib/orders";
import { formatNepalDate } from "@/lib/nepalTime";
import { cn, formatNPR } from "@/lib/utils";
import type { Sale } from "@/lib/types";

/** Only a real customer (ID, phone or email) is grouped: nameless walk-ins all share one key. */
const knownCustomer = (s: Sale) => Boolean(s.customer?.code || s.customerPhone || s.customerEmail);

/**
 * Asks before deleting orders, lists exactly what goes, and offers to put the items back in stock.
 *
 * With `allSales`, a customer who has more orders than the ones chosen gets a choice:
 * delete only the chosen order(s), or all of that customer's orders. It starts on "only these".
 */
export function DeleteOrdersDialog({ open, onClose, orders, allSales, onDeleted }: {
  open: boolean;
  onClose: () => void;
  /** The orders picked for deleting. */
  orders: Sale[];
  /** Every order, to find each customer's other orders. Leave out to delete just `orders`. */
  allSales?: Sale[];
  onDeleted: () => Promise<unknown> | void;
}) {
  const [restock, setRestock] = useState(true);
  // Customers whose every order is to go.
  const [allFor, setAllFor] = useState<Set<string>>(() => new Set());
  // Fresh choices each time it opens.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setRestock(true);
      setAllFor(new Set());
    }
  }

  // Customers among the chosen orders who have other orders as well.
  const customers = useMemo(() => {
    if (!allSales) return [];
    const chosen = new Set(orders.map(s => s.id));
    const keys = new Map<string, { key: string; name: string; chosen: Sale[]; others: Sale[] }>();
    for (const s of orders) {
      if (!knownCustomer(s)) continue;
      const key = customerKey(s);
      const entry = keys.get(key) ?? { key, name: s.customerName || s.customerPhone || "This customer", chosen: [], others: [] };
      entry.chosen.push(s);
      keys.set(key, entry);
    }
    for (const s of allSales) {
      if (chosen.has(s.id) || !knownCustomer(s)) continue;
      keys.get(customerKey(s))?.others.push(s);
    }
    return [...keys.values()].filter(c => c.others.length > 0);
  }, [orders, allSales]);

  const toDelete = useMemo(() => {
    const extra = customers.filter(c => allFor.has(c.key)).flatMap(c => c.others);
    return [...orders, ...extra].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  }, [orders, customers, allFor]);

  function choose(key: string, all: boolean) {
    setAllFor(prev => {
      const next = new Set(prev);
      if (all) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function confirm() {
    const ids = toDelete.map(s => s.id);
    const result = await mutate(() => deleteSales(ids, { restock }), {
      success: data => `Deleted ${data.deleted} order${data.deleted === 1 ? "" : "s"}${data.restocked ? ` and returned ${data.restocked} unit${data.restocked === 1 ? "" : "s"} to stock` : ""}.`,
    });
    onClose();
    if (result.ok) await onDeleted();
  }

  const n = toDelete.length;
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={confirm}
      title={`Delete ${n} order${n === 1 ? "" : "s"}?`}
      description="You can restore them from Recently deleted for 30 days."
      confirmLabel={`Delete ${n}`}
      size="lg"
    >
      {customers.map(c => {
        const all = allFor.has(c.key);
        const total = c.chosen.length + c.others.length;
        const option = (active: boolean) => cn(
          "flex flex-1 cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 text-sm transition-colors",
          active ? "border-red-400 bg-red-50 font-semibold text-foreground dark:border-red-800 dark:bg-red-950/30" : "border-border hover:bg-muted",
        );
        return (
          <fieldset key={c.key} className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800/60 dark:bg-amber-950/20">
            <legend className="sr-only">Which of {c.name}&apos;s orders to delete</legend>
            <p className="text-sm font-semibold text-foreground">
              {c.name} has {total} orders. Which do you want to delete?
            </p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <label className={option(!all)}>
                <input type="radio" name={`which-${c.key}`} checked={!all} onChange={() => choose(c.key, false)} className="mt-0.5 accent-primary" />
                <span>
                  Only {c.chosen.length === 1 ? `this order (${c.chosen[0].invoiceNumber})` : `these ${c.chosen.length} orders`}
                  <span className="block text-[11px] font-normal text-muted-foreground">Their other {c.others.length} stay</span>
                </span>
              </label>
              <label className={option(all)}>
                <input type="radio" name={`which-${c.key}`} checked={all} onChange={() => choose(c.key, true)} className="mt-0.5 accent-primary" />
                <span>
                  All {total} of their orders
                  <span className="block text-[11px] font-normal text-muted-foreground">Removes this customer from the list</span>
                </span>
              </label>
            </div>
          </fieldset>
        );
      })}

      <p className="mt-3 text-sm text-muted-foreground">These are the orders that will be deleted:</p>
      <ul className="mt-2 max-h-[40vh] overflow-y-auto divide-y divide-border rounded-lg border border-border text-sm">
        {toDelete.map(sale => (
          <li key={sale.id} className="flex items-start justify-between gap-4 px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-muted-foreground">{sale.invoiceNumber}</span>
                <span className="font-semibold text-foreground">{sale.customerName ?? "Walk-in"}</span>
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {sale.customerPhone ? `${sale.customerPhone} · ` : ""}
                {sale.items.reduce((total, i) => total + i.quantity, 0)} item(s) · {formatNepalDate(sale.createdAt)}
              </p>
              {sale.courierTrackingCode && sale.courierStatus !== "cancelled" && (
                <p className="mt-0.5 font-semibold text-amber-700 dark:text-amber-400">
                  Already with Upaya ({sale.courierTrackingCode}): deleting here doesn&apos;t cancel the pickup.
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className="font-bold text-foreground">{formatNPR(sale.totalAmount)}</span>
              <span className={cn("text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-full whitespace-nowrap", DELIVERY_STYLES[sale.deliveryStatus] ?? DELIVERY_STYLES.IN_PROCESS)}>
                {DELIVERY_STATUSES.find(d => d.value === sale.deliveryStatus)?.label ?? "In Process"}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <label className="mt-3 flex items-start gap-2 text-sm text-foreground cursor-pointer">
        <input
          type="checkbox"
          checked={restock}
          onChange={e => setRestock(e.target.checked)}
          className="mt-0.5 w-4 h-4 rounded border-border cursor-pointer accent-primary shrink-0"
        />
        Add these orders&apos; items back to stock
      </label>
    </ConfirmDialog>
  );
}
