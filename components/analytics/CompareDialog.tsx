"use client";

// Side-by-side comparison of two periods on the Analytics page: pick any two
// spans (December against January, two custom date ranges …) and see their
// numbers on the left and right, with the change from left to right.

import React, { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Columns2, Eye, EyeOff, Lock, Minus } from "lucide-react";
import { Modal } from "@/components/shared/Modal";
import { Dropdown } from "@/components/shared/Dropdown";
import { OwnerPasswordDialog } from "@/components/shared/OwnerPasswordDialog";
import { shortDay } from "@/components/shared/DateRangeCalendar";
import { nepalDate, nepalDayKey, nepalDayStart, nepalStartOfDay, nepalTodayKey } from "@/lib/nepalTime";
import { verifyOwnerPassword } from "@/app/actions";
import { buildAnalytics, change, type Analytics, type Period } from "@/lib/analytics";
import { cn, formatNPR } from "@/lib/utils";

type BuildArgs = Parameters<typeof buildAnalytics>;
type Props = {
  open: boolean;
  onClose: () => void;
  sales: BuildArgs[0];
  products: BuildArgs[1];
  categories: BuildArgs[2];
  /** Gross profit is shown only after the owner password, shared with the Analytics page. */
  grossProfitVisible: boolean;
  onGrossProfitVisible: (visible: boolean) => void;
};

/** One side: a month ("2026-12"), a year ("y2026"), or custom days. */
type Side = { pick: string; from: string; to: string };

/** The Nepal month of an instant, as "2026-12". */
const monthKey = (d: Date | number) => nepalDayKey(d).slice(0, 7);
/** The month key `by` months after "2026-12". */
const shiftMonth = (key: string, by: number) => {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const monthName = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
};

/** The days a side covers, as [start, end) at Nepal midnight. */
function spanOf(side: Side): { start: Date; end: Date } | null {
  if (side.pick === "custom") {
    if (!side.from || !side.to || side.from > side.to) return null;
    return { start: nepalDayStart(side.from), end: nepalStartOfDay(nepalDayStart(side.to), 1) };
  }
  if (side.pick.startsWith("y")) {
    const y = Number(side.pick.slice(1));
    return { start: nepalDate(y, 0, 1), end: nepalDate(y + 1, 0, 1) };
  }
  const [y, m] = side.pick.split("-").map(Number);
  return { start: nepalDate(y, m - 1, 1), end: nepalDate(y, m, 1) };
}

function labelOf(side: Side) {
  if (side.pick === "custom") {
    if (!side.from || !side.to) return "Pick the dates";
    return side.from === side.to ? shortDay(side.from) : `${shortDay(side.from)} – ${shortDay(side.to)}`;
  }
  return side.pick.startsWith("y") ? `Year ${side.pick.slice(1)}` : monthName(side.pick);
}

/** The two sides' colours: left slate, right the brand colour. */
const SIDE = {
  left: { dot: "bg-slate-400 dark:bg-slate-500", bar: "bg-slate-400/80 dark:bg-slate-500", ring: "border-slate-300 dark:border-slate-700", tint: "bg-slate-50 dark:bg-slate-900/40", text: "text-slate-600 dark:text-slate-300" },
  right: { dot: "bg-primary", bar: "bg-primary/80", ring: "border-primary/40", tint: "bg-primary/[0.04] dark:bg-primary/10", text: "text-primary dark:text-red-400" },
} as const;

function Change({ left, right, goodWhenUp = true }: { left: number; right: number; goodWhenUp?: boolean }) {
  const value = change(right, left);
  if (value === null) return <span className="text-[11px] font-semibold text-muted-foreground">{right > 0 ? "new" : "–"}</span>;
  const flat = Math.abs(value) < 0.005;
  const good = flat ? null : (value > 0) === goodWhenUp;
  const Icon = flat ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn(
      "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
      good === null ? "bg-muted text-muted-foreground" : good ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400" : "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400",
    )}>
      <Icon size={11} aria-hidden />
      {flat ? "0%" : `${value > 0 ? "+" : ""}${Math.round(value * 100)}%`}
    </span>
  );
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Two thin bars under a row: each side's share of the larger one, so the gap shows at a glance. */
function Bars({ left, right }: { left: number; right: number }) {
  const max = Math.max(left, right);
  if (max <= 0) return null;
  return (
    <div className="mt-2 max-w-xs space-y-1" aria-hidden>
      <div className="h-1 rounded-full bg-muted"><div className={cn("h-1 rounded-full", SIDE.left.bar)} style={{ width: `${(left / max) * 100}%` }} /></div>
      <div className="h-1 rounded-full bg-muted"><div className={cn("h-1 rounded-full", SIDE.right.bar)} style={{ width: `${(right / max) * 100}%` }} /></div>
    </div>
  );
}

type Line = { key: string; label: string; left: number; right: number; format: (n: number) => string; goodWhenUp?: boolean; hint?: string; bars?: boolean; hidden?: boolean };

export function CompareDialog({ open, onClose, sales, products, categories, grossProfitVisible, onGrossProfitVisible }: Props) {
  const today = nepalTodayKey();
  const thisMonth = today.slice(0, 7);
  const lastMonth = shiftMonth(thisMonth, -1);
  const [left, setLeft] = useState<Side>({ pick: lastMonth, from: "", to: "" });
  const [right, setRight] = useState<Side>({ pick: thisMonth, from: "", to: "" });
  const [asking, setAsking] = useState(false);

  // Every month since the first order, newest first, then each year, then custom dates.
  const options = useMemo(() => {
    const firstMonth = sales.length ? monthKey(Math.min(...sales.map(s => new Date(s.createdAt).getTime()))) : thisMonth;
    const months: { value: string; label: string }[] = [];
    for (let key = thisMonth; key >= firstMonth; key = shiftMonth(key, -1)) {
      months.push({ value: key, label: monthName(key) });
    }
    const years: { value: string; label: string }[] = [];
    for (let y = Number(thisMonth.slice(0, 4)); y >= Number(firstMonth.slice(0, 4)); y--) years.push({ value: `y${y}`, label: `Year ${y}` });
    return [...months, ...years, { value: "custom", label: "Custom dates…" }];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sales]);

  const build = (side: Side): Analytics | null => {
    const span = spanOf(side);
    if (!span) return null;
    const period: Period = { start: span.start, end: span.end, prevStart: null, prevEnd: null, bucket: "day" };
    return buildAnalytics(sales, products, categories, period);
  };
  const a = useMemo(() => (open ? build(left) : null), [open, left, sales, products, categories]); // eslint-disable-line react-hooks/exhaustive-deps
  const b = useMemo(() => (open ? build(right) : null), [open, right, sales, products, categories]); // eslint-disable-line react-hooks/exhaustive-deps

  const periodCard = (which: "left" | "right", side: Side, set: (s: Side) => void, data: Analytics | null) => {
    const tone = SIDE[which];
    return (
      <div className={cn("min-w-0 space-y-4 rounded-2xl border p-5 sm:p-6", tone.ring, tone.tint)}>
        <p className={cn("flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider", tone.text)}>
          <span className={cn("h-2.5 w-2.5 rounded-full", tone.dot)} aria-hidden /> {which === "left" ? "Period A" : "Period B"}
        </p>
        <Dropdown
          aria-label={which === "left" ? "Period A" : "Period B"}
          value={side.pick}
          onChange={v => set({ ...side, pick: v, ...(v === "custom" && !side.from ? { from: `${thisMonth}-01`, to: today } : {}) })}
          options={options}
          triggerClassName="py-2 bg-card"
        />
        {side.pick === "custom" && (
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[10px] font-semibold text-muted-foreground">From</span>
              <input type="date" value={side.from} max={side.to || undefined} onChange={e => set({ ...side, from: e.target.value })}
                className="w-full rounded-lg border border-border bg-card px-2 py-1.5 text-xs" />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-semibold text-muted-foreground">To</span>
              <input type="date" value={side.to} min={side.from || undefined} onChange={e => set({ ...side, to: e.target.value })}
                className="w-full rounded-lg border border-border bg-card px-2 py-1.5 text-xs" />
            </label>
          </div>
        )}
        {data ? (
          <div>
            <p className="text-3xl font-black tracking-tight tabular-nums text-foreground">{formatNPR(data.totals.sales)}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.totals.orders} order{data.totals.orders === 1 ? "" : "s"} · {data.totals.units} item{data.totals.units === 1 ? "" : "s"} sold
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Pick a start and an end date.</p>
        )}
      </div>
    );
  };

  const lines: Line[] = a && b ? [
    { key: "orders", label: "Orders", left: a.totals.orders, right: b.totals.orders, format: String, bars: true },
    { key: "avg", label: "Average order", left: a.totals.averageOrder, right: b.totals.averageOrder, format: formatNPR, bars: true },
    { key: "units", label: "Items sold", left: a.totals.units, right: b.totals.units, format: String, bars: true },
    { key: "gp", label: "Gross profit", left: a.totals.grossProfit, right: b.totals.grossProfit, format: formatNPR, bars: true, hidden: !grossProfitVisible,
      hint: grossProfitVisible ? `margin ${a.totals.sales ? pct(a.totals.grossProfit / a.totals.sales) : "0%"} → ${b.totals.sales ? pct(b.totals.grossProfit / b.totals.sales) : "0%"}` : "owner only" },
    { key: "repeat", label: "Repeat customers", left: a.totals.repeatShare, right: b.totals.repeatShare, format: pct, hint: "share of orders" },
  ] : [];
  const costLines: Line[] = a && b ? [
    { key: "disc", label: "Discounts given", left: a.totals.discounts, right: b.totals.discounts, format: formatNPR, goodWhenUp: false },
    { key: "deliv", label: "Delivery charges", left: a.totals.delivery, right: b.totals.delivery, format: formatNPR, hint: "paid on to the courier" },
    { key: "ret", label: "Returns", left: a.totals.returns, right: b.totals.returns, format: formatNPR, goodWhenUp: false, hint: `rate ${pct(a.totals.returnRate)} → ${pct(b.totals.returnRate)}` },
    { key: "cancel", label: "Cancelled orders", left: a.totals.cancelledOrders, right: b.totals.cancelledOrders, format: String, goodWhenUp: false },
    { key: "pr", label: "PR given free", left: a.totals.prValue, right: b.totals.prValue, format: formatNPR, goodWhenUp: false },
  ] : [];

  // Ranked lists (channels, payment) line up by key, so each row compares like with like.
  const paired = (pick: (x: Analytics) => { key: string; label: string; value: number }[]): Line[] => {
    if (!a || !b) return [];
    const keys = new Map<string, string>();
    for (const r of [...pick(a), ...pick(b)]) if (!keys.has(r.key)) keys.set(r.key, r.label);
    const val = (x: Analytics, k: string) => pick(x).find(r => r.key === k)?.value ?? 0;
    return [...keys].map(([key, label]) => ({ key, label, left: val(a, key), right: val(b, key), format: formatNPR, bars: true }))
      .filter(r => r.left > 0 || r.right > 0)
      .sort((x, y) => y.left + y.right - (x.left + x.right));
  };
  const channels = paired(x => x.channels.map(c => ({ key: c.key, label: c.label, value: c.sales })));
  const payment = paired(x => x.payment);

  const grid = "grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_5rem] items-center gap-x-6";

  const row = (l: Line, i: number) => (
    <div key={l.key} className={cn(grid, "px-5 py-3.5 text-[13px]", i % 2 === 1 && "bg-muted/30")}>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 truncate font-semibold text-foreground">
          {l.label}
          {l.key === "gp" && (
            <button
              type="button"
              onClick={() => (grossProfitVisible ? onGrossProfitVisible(false) : setAsking(true))}
              aria-label={grossProfitVisible ? "Hide gross profit" : "Reveal gross profit"}
              title={grossProfitVisible ? "Hide gross profit" : "Reveal gross profit"}
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {grossProfitVisible ? <Eye size={13} /> : <EyeOff size={13} />}
            </button>
          )}
        </p>
        {l.hint && <p className="truncate text-[10px] text-muted-foreground">{l.hint}</p>}
        {l.bars && !l.hidden && <Bars left={l.left} right={l.right} />}
      </div>
      {l.hidden ? (
        <>
          <p className="text-right font-bold text-muted-foreground">••••</p>
          <p className="text-right font-bold text-muted-foreground">••••</p>
          <div className="text-right"><Lock size={12} className="ml-auto text-muted-foreground" aria-hidden /></div>
        </>
      ) : (
        <>
          <p className="text-right font-bold tabular-nums">{l.format(l.left)}</p>
          <p className="text-right font-bold tabular-nums">{l.format(l.right)}</p>
          <div className="text-right"><Change left={l.left} right={l.right} goodWhenUp={l.goodWhenUp} /></div>
        </>
      )}
    </div>
  );

  const section = (title: string, list: Line[]) => list.length > 0 && (
    <section className="overflow-hidden rounded-2xl border border-border/80">
      <div className={cn(grid, "border-b border-border/60 bg-muted/50 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-muted-foreground")}>
        <span>{title}</span>
        <span className="flex items-center justify-end gap-1.5 truncate"><span className={cn("h-2 w-2 shrink-0 rounded-full", SIDE.left.dot)} aria-hidden />A</span>
        <span className="flex items-center justify-end gap-1.5 truncate"><span className={cn("h-2 w-2 shrink-0 rounded-full", SIDE.right.dot)} aria-hidden />B</span>
        <span className="text-right">Change</span>
      </div>
      {list.map(row)}
    </section>
  );

  return (
    <Modal open={open} onClose={onClose} title="Compare periods" description="Pick two periods to see their numbers side by side." icon={Columns2} size="xl" className="sm:max-w-7xl">
      <div className="space-y-6 sm:px-2 sm:py-2">
        {/* The two periods, with their sales up front */}
        <div className="relative grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-8">
          {periodCard("left", left, setLeft, a)}
          {periodCard("right", right, setRight, b)}
          {a && b && (
            <div className="pointer-events-none absolute left-1/2 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 sm:block">
              <span className="flex h-14 w-14 flex-col items-center justify-center rounded-full border border-border bg-card text-center shadow-md">
                <span className="text-[9px] font-bold uppercase text-muted-foreground">Sales</span>
                <Change left={a.totals.sales} right={b.totals.sales} />
              </span>
            </div>
          )}
        </div>

        {a && b && (
          <>
            <p className="text-[11px] text-muted-foreground">
              <span className="font-semibold text-foreground">A</span> {labelOf(left)} · <span className="font-semibold text-foreground">B</span> {labelOf(right)} · change is from A to B
            </p>
            {section("Overview", lines)}
            {section("Sales by channel", channels)}
            {section("How customers pay", payment)}
            {section("Discounts, delivery and returns", costLines)}

            {/* Top products, each period's own top 5 */}
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-8">
              {([["left", a], ["right", b]] as const).map(([which, x]) => (
                <div key={which} className={cn("rounded-2xl border p-5 sm:p-6", SIDE[which].ring)}>
                  <p className={cn("mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider", SIDE[which].text)}>
                    <span className={cn("h-2.5 w-2.5 rounded-full", SIDE[which].dot)} aria-hidden /> Top products · {which === "left" ? "A" : "B"}
                  </p>
                  <ol className="space-y-2.5">
                    {x.topProducts.slice(0, 5).map((p, i) => (
                      <li key={p.key} className="flex items-center gap-3 text-[13px]">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-bold text-muted-foreground">{i + 1}</span>
                        <span className="min-w-0 flex-1 truncate text-foreground">{p.label}</span>
                        <span className="shrink-0 font-bold tabular-nums">{formatNPR(p.value)}</span>
                      </li>
                    ))}
                    {x.topProducts.length === 0 && <li className="text-[12px] text-muted-foreground">No sales</li>}
                  </ol>
                </div>
              ))}
            </section>
            <p className="text-[11px] text-muted-foreground">Cancelled and PR orders are left out of sales, as on the rest of Analytics. Delivery charges aren&apos;t counted as sales.</p>
          </>
        )}
      </div>
      <OwnerPasswordDialog
        open={asking}
        onClose={() => setAsking(false)}
        onVerified={() => onGrossProfitVisible(true)}
        verify={verifyOwnerPassword}
        title="Reveal gross profit"
      />
    </Modal>
  );
}
