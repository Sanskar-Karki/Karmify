"use client";

// The dashboard's "Items sold" card: the pieces of each product sold today,
// yesterday, over the last 3, 7 or 30 days or on picked days, best sellers
// first, with online (delivery, Yango and website orders) and shop (bought in
// the studio) apart, and the period's total orders and revenue at the bottom.

import React, { useMemo, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { cn, formatNPR } from "@/lib/utils";
import { LowStockRowPlaceholder } from "@/components/skeletons/placeholders";
import { DateRangeCalendar, shortDay } from "@/components/shared/DateRangeCalendar";
import { itemsSold, soldPeriodRange, type PickedDays, type SoldPeriod, type SoldSale } from "@/lib/itemsSold";

const PERIODS: { key: Exclude<SoldPeriod, "custom">; label: string; phrase: string; empty: string }[] = [
  { key: "today", label: "Today", phrase: "today", empty: "Nothing sold yet today." },
  { key: "yesterday", label: "Yesterday", phrase: "yesterday", empty: "Nothing sold yesterday." },
  { key: "3days", label: "3 days", phrase: "in the last 3 days", empty: "Nothing sold in the last 3 days." },
  { key: "7days", label: "7 days", phrase: "in the last 7 days", empty: "Nothing sold in the last 7 days." },
  { key: "30days", label: "30 days", phrase: "in the last 30 days", empty: "Nothing sold in the last 30 days." },
];

/** Rows shown before "Show all". */
const TOP = 8;

// Rank, item, then online, shop and pieces. The header uses the same grid, so the columns line up.
const ROW = "grid grid-cols-[1.75rem_minmax(0,1fr)_3rem_2.5rem_3rem] items-center gap-x-2 sm:grid-cols-[2rem_minmax(0,1fr)_4.5rem_4.5rem_4.5rem] sm:gap-x-3";

const TAB = "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer";
const tabState = (active: boolean) => (active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "5 Dec 2026", or "1 Dec 2026 – 10 Dec 2026". */
const pickedLabel = (days: PickedDays) => (days.start === days.end ? shortDay(days.start) : `${shortDay(days.start)} – ${shortDay(days.end)}`);

export function ItemsSold({ sales, loading, className }: { sales: SoldSale[]; loading: boolean; className?: string }) {
  const [period, setPeriod] = useState<SoldPeriod>("today");
  const [picked, setPicked] = useState<PickedDays | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const customButton = useRef<HTMLButtonElement>(null);

  const sold = useMemo(() => itemsSold(sales, soldPeriodRange(period, picked)), [sales, period, picked]);
  const rows = showAll ? sold.items : sold.items.slice(0, TOP);

  const preset = PERIODS.find(p => p.key === period);
  const phrase = preset?.phrase
    ?? (picked ? (picked.start === picked.end ? `on ${shortDay(picked.start)}` : `from ${shortDay(picked.start)} to ${shortDay(picked.end)}`) : "");
  const empty = preset?.empty ?? "Nothing sold on these days.";

  const choose = (next: SoldPeriod) => {
    setPeriod(next);
    setShowAll(false);
  };

  return (
    <section className={className} aria-labelledby="sold-title">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h2 id="sold-title" className="text-base font-bold text-foreground">Items sold</h2>
          <p className="text-[11px] text-muted-foreground">
            {loading
              ? "Counting what sold…"
              : sold.pieces === 0
                ? empty
                : `${plural(sold.pieces, "piece")} of ${plural(sold.items.length, "item")} ${phrase} · best sellers first`}
          </p>
        </div>
        {/* One line that scrolls sideways on phones, as the Sales card's picker does. */}
        <div role="group" aria-label="Items sold over" className="flex max-w-full items-center gap-1 self-start overflow-x-auto rounded-xl border border-border bg-muted p-1">
          {PERIODS.map(p => (
            <button key={p.key} type="button" aria-pressed={period === p.key} onClick={() => choose(p.key)} className={cn(TAB, tabState(period === p.key))}>
              {p.label}
            </button>
          ))}
          <button
            ref={customButton}
            type="button"
            aria-pressed={period === "custom"}
            aria-haspopup="dialog"
            onClick={() => setPickerOpen(open => !open)}
            className={cn(TAB, tabState(period === "custom"))}
          >
            <CalendarDays size={13} aria-hidden />
            {period === "custom" && picked ? pickedLabel(picked) : "Custom"}
          </button>
        </div>
        {pickerOpen && (
          <DateRangeCalendar
            open={pickerOpen}
            onClose={() => setPickerOpen(false)}
            anchorRef={customButton}
            initialStart={picked?.start}
            initialEnd={picked?.end}
            onApply={(start, end) => {
              setPicked({ start, end });
              choose("custom");
              setPickerOpen(false);
            }}
          />
        )}
      </div>

      {(loading || sold.items.length > 0) && (
        <div className={cn(ROW, "mt-4 border-b border-border/60 pb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground sm:text-[11px]")}>
          <span className="col-start-2">Item</span>
          <span className="text-right" title="Sent out: delivery, Yango and website orders">Online</span>
          <span className="text-right" title="Bought in the studio (walk-ins)">Shop</span>
          <span className="text-right">Pieces</span>
        </div>
      )}
      {loading ? (
        <div className="mt-2 space-y-2">
          {Array.from({ length: 4 }, (_, i) => <LowStockRowPlaceholder key={i} />)}
        </div>
      ) : sold.items.length === 0 ? (
        <p className="py-10 text-center text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ol className="divide-y divide-border/50">
          {rows.map((row, i) => (
            <li key={row.productId} className={cn(ROW, "py-2.5")}>
              <span className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-border/50 bg-muted text-xs font-black text-muted-foreground sm:h-8 sm:w-8">
                {i + 1}
              </span>
              <span className="min-w-0">
                {/* Two lines on phones, so a long name still reads; one line on wider screens. */}
                <span className="line-clamp-2 break-words text-sm font-bold leading-snug text-foreground sm:line-clamp-1">{row.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{formatNPR(row.value)}</span>
              </span>
              <span className="text-right text-sm tabular-nums text-muted-foreground">{row.online}</span>
              <span className="text-right text-sm tabular-nums text-muted-foreground">{row.shop}</span>
              <span className="text-right text-base font-black tabular-nums text-foreground">{row.pieces}</span>
            </li>
          ))}
        </ol>
      )}
      {!loading && sold.items.length > TOP && (
        <button
          type="button"
          onClick={() => setShowAll(v => !v)}
          aria-expanded={showAll}
          className="mt-1 w-full rounded-lg py-2 text-center text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground cursor-pointer"
        >
          {showAll ? `Show the top ${TOP}` : `Show all ${sold.items.length} items`}
        </button>
      )}
      {/* The same orders and money as "Orders today" and "Sales today" (and the POS), for the chosen days. */}
      {!loading && (sold.orders > 0 || sold.revenue > 0) && (
        <dl className="mt-2 flex items-end justify-end gap-6 border-t border-border/60 pt-3 sm:gap-8">
          <div className="text-right">
            <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground sm:text-[11px]">Total orders</dt>
            <dd className="text-base font-black tabular-nums text-foreground">{sold.orders}</dd>
          </div>
          <div className="text-right">
            <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground sm:text-[11px]">Total revenue</dt>
            <dd className="text-base font-black tabular-nums text-foreground">{formatNPR(sold.revenue)}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
