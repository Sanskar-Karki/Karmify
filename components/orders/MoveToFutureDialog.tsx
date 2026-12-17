"use client";

import React, { useState } from "react";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { Modal } from "@/components/shared/Modal";
import { Button } from "@/components/shared/Button";
import { moveOrdersToFuture } from "@/app/actions";
import { mutate } from "@/lib/mutate";
import { addDays, MAX_DAYS_AHEAD, nepalToday, sendOnLabel } from "@/lib/futureOrders";
import { cn } from "@/lib/utils";
import type { Sale } from "@/lib/types";

/**
 * Why an order can't move to future orders, or null when it can. The server checks
 * again (and also refuses orders another order exchanged items from).
 */
function cantMove(sale: Sale): string | null {
  if (sale.deliveryStatus !== "IN_PROCESS") return "not in process";
  if (sale.courierTrackingCode && sale.courierStatus !== "cancelled") return "booked with Upaya";
  if (sale.source === "website") return "a website order";
  if (sale.exchange !== null && typeof sale.exchange === "object") return "an exchange";
  if (!sale.customerName?.trim()) return "no customer name: add one first";
  return null;
}

type When = "date" | "nodate";

/**
 * Moves the ticked orders to future orders, for customers who now want theirs sent
 * later: on a date (moved back to the orders automatically that morning), or with
 * no date yet (moved back with "Move to orders" when it's time).
 */
export function MoveToFutureDialog({ open, onClose, orders, onMoved }: {
  open: boolean;
  onClose: () => void;
  orders: Sale[];
  onMoved: () => void | Promise<void>;
}) {
  const today = nepalToday();
  const [when, setWhen] = useState<When>("date");
  const [sendOn, setSendOn] = useState(() => addDays(nepalToday(), 1));
  const [saving, setSaving] = useState(false);

  const blocked = orders.map(sale => ({ sale, reason: cantMove(sale) })).filter(o => o.reason);
  const movable = orders.length - blocked.length;

  async function move() {
    if (when === "date" && (!sendOn || sendOn <= today)) return void toast.error("Choose a date after today.");
    setSaving(true);
    const result = await mutate(
      () => moveOrdersToFuture(orders.map(o => o.id), when === "date" ? { kind: "scheduled", sendOn } : { kind: "restock" }),
      {
        success: data => {
          const moved = `Moved ${data.moved} order${data.moved === 1 ? "" : "s"} to future orders${data.sendOn ? `, to send on ${sendOnLabel(data.sendOn)}` : ""}.`;
          const skipped = data.skipped.length
            ? ` Not moved: ${data.skipped.slice(0, 3).map(s => `${s.invoiceNumber} (${s.reason})`).join("; ")}${data.skipped.length > 3 ? ` and ${data.skipped.length - 3} more` : ""}.`
            : "";
          return moved + skipped;
        },
      }
    );
    setSaving(false);
    if (result.ok) {
      onClose();
      await onMoved();
    }
  }

  const option = (value: When, title: string, hint: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={when === value}
      onClick={() => setWhen(value)}
      className={cn(
        "w-full rounded-xl border px-3.5 py-2.5 text-left transition-colors",
        when === value ? "border-primary bg-primary/5" : "border-border hover:bg-muted"
      )}
    >
      <span className="block text-sm font-semibold text-foreground">{title}</span>
      <span className="block text-[12px] text-muted-foreground">{hint}</span>
    </button>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={saving}
      icon={CalendarClock}
      size="sm"
      title="Send to future orders"
      description={`${orders.length} order${orders.length === 1 ? "" : "s"} selected`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving} className="flex-1">Cancel</Button>
          <Button onClick={move} loading={saving} disabled={movable === 0} className="flex-1">
            {saving ? "Moving…" : `Move ${movable} order${movable === 1 ? "" : "s"}`}
          </Button>
        </>
      }
    >
      <div className="space-y-3 p-5 sm:p-6">
        <div role="radiogroup" aria-label="When to send" className="space-y-2">
          {option("date", "Send on a date", "Goes back to the orders by itself at 12:00 a.m. on that day.")}
          {when === "date" && (
            <input
              type="date"
              aria-label="Date to send on"
              value={sendOn}
              min={addDays(today, 1)}
              max={addDays(today, MAX_DAYS_AHEAD)}
              onChange={e => setSendOn(e.target.value)}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 sm:text-sm"
            />
          )}
          {option("nodate", "No date yet", "Stays in future orders until you press Move to orders.")}
        </div>
        <p className="text-[12px] text-muted-foreground">
          Their items stay set aside for these customers, so nobody else can buy them. Moved back, each gets a new invoice number.
        </p>
        {blocked.length > 0 && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-50">
            <p className="font-semibold">{blocked.length === orders.length ? "None of these can move:" : `${blocked.length} won't move:`}</p>
            <ul className="mt-1 space-y-0.5">
              {blocked.slice(0, 5).map(({ sale, reason }) => (
                <li key={sale.id}>{sale.invoiceNumber}: {reason}</li>
              ))}
              {blocked.length > 5 && <li>and {blocked.length - 5} more</li>}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
