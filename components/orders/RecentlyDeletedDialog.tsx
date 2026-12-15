"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArchiveRestore, Globe, RotateCcw, Trash2 } from "lucide-react";
import { listDeletedSales, purgeDeletedSale, restoreDeletedSale } from "@/app/actions";
import { Modal } from "@/components/shared/Modal";
import { Button } from "@/components/shared/Button";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { mutate } from "@/lib/mutate";
import { toast } from "sonner";
import { cn, formatNPR } from "@/lib/utils";
import type { ActionResult } from "@/lib/types";
import { formatNepalDate } from "@/lib/nepalTime";

type DeletedList = Awaited<ReturnType<typeof listDeletedSales>> extends ActionResult<infer T> ? T : never;
type Deleted = DeletedList extends (infer R)[] ? R : never;

const ago = (d: Date | string) => {
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  if (days <= 0) return "today";
  return days === 1 ? "yesterday" : `${days} days ago`;
};
const daysLeft = (d: Date | string) => Math.max(0, 30 - Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000));

/** Orders deleted in the last 30 days, each one restorable or removable for good. */
export function RecentlyDeletedDialog({ open, onClose, onRestored }: { open: boolean; onClose: () => void; onRestored: () => Promise<unknown> | void }) {
  const [rows, setRows] = useState<Deleted[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<Deleted | null>(null);
  const [takeStock, setTakeStock] = useState(true);
  const [purging, setPurging] = useState<Deleted | null>(null);
  // Ticked orders, for restoring or deleting several at once.
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [bulk, setBulk] = useState<"restore" | "purge" | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const tickedRows = (rows ?? []).filter(r => ticked.has(r.id));
  const allTicked = rows !== null && rows.length > 0 && tickedRows.length === rows.length;
  const anyRestocked = tickedRows.some(r => r.restocked);
  function tick(id: string) {
    setTicked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const tickAll = () => setTicked(allTicked ? new Set() : new Set((rows ?? []).map(r => r.id)));

  const load = useCallback(async () => {
    const result = await listDeletedSales();
    const list = result.ok ? result.data : [];
    setRows(list);
    // Ticks only for orders still in the list.
    setTicked(prev => new Set(list.filter(r => prev.has(r.id)).map(r => r.id)));
  }, []);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [open, load]);

  async function restore(row: Deleted, withStock: boolean) {
    setBusy(row.id);
    const result = await mutate(() => restoreDeletedSale(row.id, { takeStock: withStock }), {
      success: r => `${r.invoiceNumber} restored${r.renumbered ? " (its number was taken, so it got a new one)" : ""}${r.unitsTaken ? ` · ${r.unitsTaken} unit${r.unitsTaken === 1 ? "" : "s"} taken out of stock again` : ""}.`,
    });
    setBusy(null);
    if (result.ok) {
      setRestoring(null);
      await Promise.all([load(), onRestored()]);
    }
  }

  async function purge(row: Deleted) {
    setBusy(row.id);
    const result = await mutate(() => purgeDeletedSale(row.id), { success: r => `${r.invoiceNumber} deleted for good.` });
    setBusy(null);
    if (result.ok) {
      setPurging(null);
      await load();
    }
  }

  /**
   * The ticked orders, one after another with the same steps as their own buttons, so
   * each is checked on its own (one that can't be restored doesn't stop the rest).
   */
  async function runBulk(kind: "restore" | "purge") {
    const list = kind === "restore"
      // Oldest order first, so restored orders keep their places.
      ? [...tickedRows].sort((a, b) => +new Date(a.orderedAt ?? a.deletedAt) - +new Date(b.orderedAt ?? b.deletedAt))
      : tickedRows;
    let done = 0;
    const failed: string[] = [];
    let units = 0;
    let renumbered = 0;
    setBusy("bulk");
    for (const row of list) {
      setProgress(`${kind === "restore" ? "Restoring" : "Deleting"} ${done + failed.length + 1} of ${list.length}…`);
      try {
        if (kind === "restore") {
          const r = await restoreDeletedSale(row.id, { takeStock: row.restocked && takeStock });
          if (r.ok) { done++; units += r.data.unitsTaken ?? 0; if (r.data.renumbered) renumbered++; }
          else failed.push(`${row.invoiceNumber}: ${r.message}`);
        } else {
          const r = await purgeDeletedSale(row.id);
          if (r.ok) done++;
          else failed.push(`${row.invoiceNumber}: ${r.message}`);
        }
      } catch {
        failed.push(`${row.invoiceNumber}: couldn't reach the server`);
      }
    }
    setProgress(null);
    setBusy(null);
    setBulk(null);
    if (done > 0) {
      toast.success(kind === "restore"
        ? `Restored ${done} order${done === 1 ? "" : "s"}${units ? ` · ${units} unit${units === 1 ? "" : "s"} taken out of stock again` : ""}${renumbered ? ` · ${renumbered} got a new number (theirs was taken)` : ""}.`
        : `Deleted ${done} order${done === 1 ? "" : "s"} for good.`);
    }
    if (failed.length > 0) {
      toast.error(`${failed.length} couldn't be ${kind === "restore" ? "restored" : "deleted"}: ${failed.join("; ")}`, { duration: 12000 });
    }
    setTicked(new Set());
    await Promise.all([load(), kind === "restore" && done > 0 ? onRestored() : undefined]);
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="lg"
        icon={ArchiveRestore}
        title="Recently deleted"
        description="Deleted orders are kept for 30 days. Restore one to put it back exactly as it was."
      >
        {rows === null ? (
          <div className="space-y-2 p-5" aria-busy="true">
            {[0, 1, 2].map(i => <div key={i} className="h-16 rounded-xl bg-muted animate-pulse" />)}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-14 text-center text-muted-foreground">
            <ArchiveRestore size={28} className="opacity-40" />
            <p className="text-sm font-semibold">Nothing deleted recently</p>
            <p className="text-xs">Orders you delete show up here for 30 days.</p>
          </div>
        ) : (
          <>
          <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-5 py-2.5">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-muted-foreground">
              <input type="checkbox" checked={allTicked} onChange={tickAll} disabled={busy !== null} className="h-4 w-4 cursor-pointer rounded border-border accent-primary" />
              {tickedRows.length > 0 ? `${tickedRows.length} selected` : `Select all (${rows.length})`}
            </label>
            {progress ? (
              <span className="text-xs font-semibold text-foreground" role="status">{progress}</span>
            ) : tickedRows.length > 0 && (
              <div className="flex gap-2">
                <Button
                  onClick={() => { setTakeStock(true); setBulk("restore"); }}
                  disabled={busy !== null}
                  className="px-3 py-1.5 text-xs rounded-lg"
                >
                  <RotateCcw size={13} /> Restore {tickedRows.length}
                </Button>
                <Button variant="danger" onClick={() => setBulk("purge")} disabled={busy !== null} className="px-3 py-1.5 text-xs rounded-lg">
                  <Trash2 size={13} /> Delete {tickedRows.length} for good
                </Button>
              </div>
            )}
          </div>
          <ul className="divide-y divide-border">
            {rows.map(row => (
              <li key={row.id} className={cn("flex flex-wrap items-start gap-3 px-5 py-4 sm:flex-nowrap", ticked.has(row.id) && "bg-primary/5")}>
                <input
                  type="checkbox"
                  checked={ticked.has(row.id)}
                  onChange={() => tick(row.id)}
                  disabled={busy !== null}
                  aria-label={`Select ${row.invoiceNumber}`}
                  className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-border accent-primary"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-foreground">
                    <span className="font-mono">{row.invoiceNumber}</span>
                    <span className="font-semibold">· {row.customerName || "Walk-in Customer"}</span>
                    {row.website && <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-bold uppercase text-muted-foreground"><Globe size={10} /> Website</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatNPR(row.totalAmount)} · {row.itemCount} item{row.itemCount === 1 ? "" : "s"}
                    {row.orderedAt && ` · ordered ${formatNepalDate(row.orderedAt)}`}
                  </p>
                  <p className="truncate text-xs text-muted-foreground" title={row.items.map(i => `${i.quantity}× ${i.name}${i.variant ? ` (${i.variant})` : ""}`).join(", ")}>
                    {row.items.map(i => `${i.quantity}× ${i.name}${i.variant ? ` (${i.variant})` : ""}`).join(", ")}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Deleted {ago(row.deletedAt)} · {row.restocked ? "its items were put back in stock" : "stock wasn't changed"} ·{" "}
                    <span className={cn(daysLeft(row.deletedAt) <= 3 && "font-semibold text-amber-600 dark:text-amber-400")}>gone for good in {daysLeft(row.deletedAt)} day{daysLeft(row.deletedAt) === 1 ? "" : "s"}</span>
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    onClick={() => (row.restocked ? (setTakeStock(true), setRestoring(row)) : void restore(row, false))}
                    loading={busy === row.id && !purging}
                    disabled={busy !== null}
                    className="px-3 py-1.5 text-xs rounded-lg"
                  >
                    <RotateCcw size={13} /> Restore
                  </Button>
                  <Button variant="secondary" onClick={() => setPurging(row)} disabled={busy !== null} aria-label={`Delete ${row.invoiceNumber} for good`} className="px-2.5 py-1.5 text-xs rounded-lg">
                    <Trash2 size={13} />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          </>
        )}
      </Modal>

      <ConfirmDialog
        open={bulk === "restore"}
        onClose={() => setBulk(null)}
        onConfirm={() => runBulk("restore")}
        title={`Restore ${tickedRows.length} order${tickedRows.length === 1 ? "" : "s"}?`}
        description={`They go back to the orders exactly as they were: ${tickedRows.map(r => r.invoiceNumber).join(", ")}.`}
        confirmLabel={`Restore ${tickedRows.length}`}
      >
        {anyRestocked && (
          <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm text-foreground">
            <input type="checkbox" checked={takeStock} onChange={e => setTakeStock(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary" />
            Take their items out of stock again (for the {tickedRows.filter(r => r.restocked).length} whose items were put back when deleted)
          </label>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={bulk === "purge"}
        onClose={() => setBulk(null)}
        onConfirm={() => runBulk("purge")}
        title={`Delete ${tickedRows.length} order${tickedRows.length === 1 ? "" : "s"} for good?`}
        description={`They can't be restored after this: ${tickedRows.map(r => r.invoiceNumber).join(", ")}.`}
        confirmLabel={`Delete ${tickedRows.length} for good`}
      />

      <ConfirmDialog
        open={restoring !== null}
        onClose={() => setRestoring(null)}
        onConfirm={() => (restoring ? restore(restoring, takeStock) : undefined)}
        title={`Restore ${restoring?.invoiceNumber ?? ""}?`}
        description="When this order was deleted, its items were put back in stock."
        confirmLabel="Restore order"
      >
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm text-foreground">
          <input type="checkbox" checked={takeStock} onChange={e => setTakeStock(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary" />
          Take its items out of stock again (they went with this order)
        </label>
      </ConfirmDialog>

      <ConfirmDialog
        open={purging !== null}
        onClose={() => setPurging(null)}
        onConfirm={() => (purging ? purge(purging) : undefined)}
        title={`Delete ${purging?.invoiceNumber ?? ""} for good?`}
        description="It can't be restored after this."
        confirmLabel="Delete for good"
      />
    </>
  );
}
