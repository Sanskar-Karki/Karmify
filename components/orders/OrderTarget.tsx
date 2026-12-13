"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, CircleCheck, Pencil, Target, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { getOrderTargets, setOrderTarget } from "@/app/actions";
import { Modal } from "@/components/shared/Modal";
import { Button } from "@/components/shared/Button";
import { Pulse } from "@/components/shared/Pulse";
import { DateRangeCalendar, shortDay } from "@/components/shared/DateRangeCalendar";
import { nepalDayKey, nepalParts, nepalStartOfDay, nepalStartOfMonth, nepalTodayKey } from "@/lib/nepalTime";
import { cn } from "@/lib/utils";
import { useOwnerUnlocked } from "@/lib/ownerLock";

/** The Orders page's date filters a target can be kept for, in the order they're listed. */
const TARGET_RANGES = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "3days", label: "Last 3 days" },
  { value: "7days", label: "Last 7 days" },
  { value: "week", label: "This week" },
  { value: "30days", label: "Last 30 days" },
  { value: "month", label: "This month" },
  { value: "lastmonth", label: "Last month" },
] as const;

/** A target key as the Orders page's date filter: preset keys are the filter, "custom:a:b" is Custom from a to b. */
export function parseTargetKey(key: string) {
  const m = /^custom:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(key);
  return m ? { filter: "custom", start: m[1], end: m[2] } : { filter: key, start: "", end: "" };
}

/** The target key for the page's date filter, or null for All Time (or Custom with no dates yet). */
export function targetKeyOf(filter: string, start: string, end: string) {
  if (filter === "custom") {
    if (!start) return null;
    return `custom:${start}:${end && end >= start ? end : start}`;
  }
  return TARGET_RANGES.some(r => r.value === filter) ? filter : null;
}

const customKey = (start: Date, end: Date) => `custom:${nepalDayKey(start)}:${nepalDayKey(end)}`;

/**
 * The quick picks for a new target: today and ahead only, since a target is
 * something to reach. Today, This week and This month carry on to each new
 * day, week and month; Tomorrow, Next week and Next month are those dates.
 */
function quickPicks(now = new Date()) {
  const day = (offset: number) => nepalStartOfDay(now, offset);
  // Weeks start on Sunday, as on the Orders page.
  const nextSunday = 7 - nepalParts(now).weekday;
  return [
    { key: "today", label: "Today" },
    { key: customKey(day(1), day(1)), label: "Tomorrow" },
    { key: "week", label: "This week" },
    { key: customKey(day(nextSunday), day(nextSunday + 6)), label: "Next week" },
    { key: "month", label: "This month" },
    { key: customKey(nepalStartOfMonth(now, 1), nepalStartOfDay(nepalStartOfMonth(now, 2), -1)), label: "Next month" },
  ];
}

/** Whether a range is today or later: Today, This week, This month, or picked dates not over yet. */
function isAhead(key: string) {
  if (key.startsWith("custom:")) return parseTargetKey(key).end >= nepalTodayKey();
  return key === "today" || key === "week" || key === "month";
}

/** A target's first and last day (Nepal days), as shown when hovering it. */
function datesOf(key: string, now = new Date()) {
  const day = (offset: number) => nepalDayKey(nepalStartOfDay(now, offset));
  const lastOfMonth = (offset: number) => nepalDayKey(nepalStartOfDay(nepalStartOfMonth(now, offset + 1), -1));
  const weekday = nepalParts(now).weekday;
  switch (key) {
    case "today": return { start: day(0), end: day(0) };
    case "yesterday": return { start: day(-1), end: day(-1) };
    case "3days": return { start: day(-2), end: day(0) };
    case "7days": return { start: day(-6), end: day(0) };
    case "30days": return { start: day(-29), end: day(0) };
    // Sunday to Saturday.
    case "week": return { start: day(-weekday), end: day(6 - weekday) };
    case "month": return { start: nepalDayKey(nepalStartOfMonth(now)), end: lastOfMonth(0) };
    case "lastmonth": return { start: nepalDayKey(nepalStartOfMonth(now, -1)), end: lastOfMonth(-1) };
    default: return parseTargetKey(key);
  }
}

/** "13 Dec 2026", or "1 Dec – 31 Dec 2026" (the year once when both days share it). */
function datesText(key: string) {
  const { start, end } = datesOf(key);
  const fmt = (k: string, year: boolean) =>
    new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
  if (start === end) return fmt(start, true);
  return `${fmt(start, start.slice(0, 4) !== end.slice(0, 4))} – ${fmt(end, true)}`;
}

function labelOf(key: string) {
  const preset = TARGET_RANGES.find(r => r.value === key);
  if (preset) return preset.label;
  const quick = quickPicks().find(q => q.key === key);
  if (quick) return quick.label;
  const { start, end } = parseTargetKey(key);
  return start === end ? shortDay(start) : `${shortDay(start)} – ${shortDay(end)}`;
}

/** Saved targets in the order they're listed: the fixed ranges first, then picked dates, newest first. */
function sortedKeys(targets: Record<string, number>) {
  const order = TARGET_RANGES.map(r => r.value as string);
  const keys = Object.keys(targets);
  const fixed = order.filter(k => keys.includes(k));
  const custom = keys.filter(k => k.startsWith("custom:")).sort().reverse();
  return [...fixed, ...custom];
}

/**
 * How far along a target is, as a colour: amber while getting going, blue past
 * halfway, green once reached. Text colours are the darker shade, for contrast.
 */
function toneOf(count: number, target: number) {
  const share = count / target;
  if (share >= 1) return { fill: "from-emerald-400 to-emerald-500", text: "text-emerald-600 dark:text-emerald-400", badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
  if (share >= 0.5) return { fill: "from-sky-400 to-sky-500", text: "text-sky-600 dark:text-sky-400", badge: "bg-sky-500/15 text-sky-700 dark:text-sky-300" };
  return { fill: "from-amber-400 to-amber-500", text: "text-amber-600 dark:text-amber-400", badge: "bg-amber-500/15 text-amber-700 dark:text-amber-300" };
}

/** A target's bar. It fills from empty when it first shows, so progress reads at a glance. */
function ProgressBar({ count, target, className }: { count: number; target: number; className?: string }) {
  const pct = Math.round((count / target) * 100);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <span
      className={cn("relative block h-2 overflow-hidden rounded-full bg-muted-foreground/15", className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={target}
      aria-valuenow={Math.min(count, target)}
      aria-label={`${pct}% of the target`}
    >
      <span
        className={cn(
          "absolute inset-y-0 left-0 rounded-full bg-gradient-to-r transition-[width] duration-700 ease-out motion-reduce:transition-none",
          toneOf(count, target).fill
        )}
        style={{ width: `${shown ? Math.min(100, Math.max(pct, count > 0 ? 4 : 0)) : 0}%` }}
      />
    </span>
  );
}

/** "60%", or "✓ 105%" once the target is reached, as a small coloured badge. */
function PercentBadge({ count, target }: { count: number; target: number }) {
  const pct = Math.round((count / target) * 100);
  const done = count >= target;
  return (
    <span className={cn("inline-flex items-center gap-0.5 rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums", toneOf(count, target).badge)}>
      {done && <CircleCheck size={10} aria-hidden />}
      {pct}%
    </span>
  );
}

/** Orders in a target's dates: those that count, and those left out (shown so the total adds up). */
export type TargetCount = { count: number; cancelled: number; returned: number; pr: number };

/** "2 cancelled · 5 returned · 4 PR", or "" when nothing was left out. */
function skippedText(c: TargetCount) {
  return [
    c.cancelled && `${c.cancelled} cancelled`,
    c.returned && `${c.returned} returned`,
    c.pr && `${c.pr} PR`,
  ].filter(Boolean).join(" · ");
}

type Props = {
  /** The target key of the page's date filter, or null for All Time. */
  currentKey: string | null;
  /** Orders placed in a target's dates. */
  countFor: (key: string) => TargetCount;
  loading: boolean;
};

/**
 * The summary strip's order targets: a "Set target" button, then each saved
 * target with its orders so far, a progress bar and the percent. Clicking any
 * of them opens the targets window to add, change or delete targets. Picked
 * dates that are over drop off the strip (they stay listed in the window).
 */
export function OrderTarget({ currentKey, countFor, loading }: Props) {
  const [targets, setTargets] = useState<Record<string, number> | null>(null);
  // The range the window opens on, or null when it's closed.
  const [openOn, setOpenOn] = useState<string | null>(null);
  // Staff see the targets; only the owner (this device unlocked) can set them.
  const canEdit = useOwnerUnlocked();

  useEffect(() => {
    let live = true;
    getOrderTargets().then(res => {
      if (live) setTargets(res.ok ? res.data : {});
    });
    return () => {
      live = false;
    };
  }, []);

  const today = nepalTodayKey();
  const shown = targets ? sortedKeys(targets).filter(k => !k.startsWith("custom:") || parseTargetKey(k).end >= today) : [];
  const item = "-mx-1 flex items-center gap-1.5 whitespace-nowrap rounded-md px-1 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  // Each saved target: a pill with its name, orders so far, bar and percent.
  const pill = "flex items-center gap-2 whitespace-nowrap rounded-full border border-border/70 bg-card/70 py-0.5 pl-2.5 pr-1 transition-colors hover:border-border hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <>
      {canEdit && <button type="button" onClick={() => setOpenOn(currentKey ?? "today")} title="Add, change or delete order targets for any dates" className={item}>
        <Target size={13} aria-hidden />
        <span className="font-semibold text-foreground underline decoration-dotted underline-offset-2">Set target</span>
      </button>}
      {targets === null || loading ? (
        <Pulse className="h-3.5 w-28" />
      ) : (
        shown.map(k => {
          const counted = countFor(k);
          const { count } = counted;
          const skipped = skippedText(counted);
          const target = targets[k];
          const pct = Math.round((count / target) * 100);
          const current = k === currentKey;
          return (
            <button
              key={k}
              type="button"
              // Staff: tapping just shows the dates (the tooltip), nothing to change.
              onClick={() => { if (canEdit) setOpenOn(k); }}
              aria-label={`${labelOf(k)}, ${datesText(k)}: ${count.toLocaleString()} of ${target.toLocaleString()} orders, ${pct}%.${canEdit ? " Change the target." : ""}`}
              aria-current={current ? "true" : undefined}
              className={cn(pill, "group relative", current && "border-foreground/25 bg-muted text-foreground")}
            >
              {/* Hovering (or tabbing to) a target shows its first and last day. */}
              <span
                role="tooltip"
                className="pointer-events-none absolute left-0 top-full z-30 mt-1.5 hidden whitespace-nowrap rounded-lg border bg-popover px-2.5 py-1.5 text-left text-[11px] font-normal text-popover-foreground shadow-lg group-hover:block group-focus:block"
              >
                <span className="block font-semibold">{datesText(k)}</span>
                <span className="block text-muted-foreground">
                  {count.toLocaleString()} of {target.toLocaleString()} orders · {Math.max(0, target - count).toLocaleString()} to go
                </span>
                {skipped && <span className="block text-muted-foreground">Not counted: {skipped}</span>}
              </span>
              <span className={cn("font-medium", current && "font-semibold")}>{labelOf(k)}</span>
              <span className="tabular-nums">
                <span className="font-bold text-foreground">{count.toLocaleString()}</span>
                <span className="text-muted-foreground">/{target.toLocaleString()}</span>
              </span>
              <ProgressBar count={count} target={target} className="w-16 sm:w-20" />
              <PercentBadge count={count} target={target} />
            </button>
          );
        })
      )}
      {openOn && targets && canEdit && (
        <TargetsDialog targets={targets} onChange={setTargets} onClose={() => setOpenOn(null)} startKey={openOn} countFor={countFor} />
      )}
    </>
  );
}

function TargetsDialog({ targets, onChange, onClose, startKey, countFor }: {
  targets: Record<string, number>;
  onChange: (targets: Record<string, number>) => void;
  onClose: () => void;
  startKey: string;
  countFor: (key: string) => TargetCount;
}) {
  // The range being added or changed, and its number of orders. It opens on the
  // dates being viewed when a target can still be aimed at (or one is saved), else Today.
  const [key, setKey] = useState(() => (targets[startKey] !== undefined || isAhead(startKey) ? startKey : "today"));
  const [draft, setDraft] = useState(() => (targets[key] ? String(targets[key]) : ""));
  const [saving, setSaving] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const customAnchor = useRef<HTMLButtonElement>(null);
  const picks = useMemo(() => quickPicks(), []);
  const isCustom = key.startsWith("custom:") && !picks.some(p => p.key === key);
  const keys = useMemo(() => sortedKeys(targets), [targets]);

  function choose(next: string) {
    setKey(next);
    setDraft(targets[next] ? String(targets[next]) : "");
  }

  async function save(saveKey: string, value: number | null) {
    setSaving(saveKey);
    const res = await setOrderTarget(saveKey, value);
    setSaving(null);
    if (!res.ok) return void toast.error(res.message);
    onChange(res.data);
    if (value === null) {
      toast.success(`Target for ${labelOf(saveKey)} deleted`);
      if (saveKey === key) setDraft("");
    } else {
      toast.success(`Target for ${labelOf(saveKey)}: ${value.toLocaleString()} orders`);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(draft.trim());
    if (!draft.trim() || !Number.isInteger(n) || n < 1) return void toast.error("Type how many orders: a whole number, 1 or more.");
    void save(key, n);
  }

  const chip = (active: boolean) =>
    cn(
      "rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors",
      active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
    );
  const customDates = isCustom ? parseTargetKey(key) : null;

  return (
    <Modal open onClose={onClose} title="Order targets" icon={Target} description="How many orders to aim for, for any dates." busy={saving !== null}>
      <form onSubmit={submit} className="space-y-3 rounded-xl border bg-muted/40 p-3.5">
        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Add or change a target</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Dates">
          {picks.map(p => (
            <button key={p.key} type="button" aria-pressed={key === p.key} onClick={() => choose(p.key)} className={chip(key === p.key)}>
              {p.label}
              {targets[p.key] ? <span className="ml-1 opacity-70">· {targets[p.key]}</span> : null}
            </button>
          ))}
          <button ref={customAnchor} type="button" aria-pressed={isCustom} onClick={() => setPickerOpen(true)} className={cn(chip(isCustom), "flex items-center gap-1")}>
            <CalendarDays size={13} aria-hidden />
            {isCustom ? labelOf(key) : "Pick dates"}
          </button>
          <DateRangeCalendar
            open={pickerOpen}
            onClose={() => setPickerOpen(false)}
            anchorRef={customAnchor}
            days="future"
            initialStart={customDates?.start || undefined}
            initialEnd={customDates?.end || undefined}
            onApply={(start, end) => {
              choose(`custom:${start}:${end && end >= start ? end : start}`);
              setPickerOpen(false);
            }}
          />
        </div>
        <div className="flex items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            data-autofocus
            value={draft}
            onChange={e => setDraft(e.target.value)}
            placeholder="Number of orders"
            aria-label={`Target for ${labelOf(key)}, in orders`}
            className="min-w-0 flex-1 rounded-lg border bg-background px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <Button type="submit" loading={saving === key} disabled={saving !== null} className="shrink-0 px-4 py-2 text-sm">
            {targets[key] ? "Change" : "Add target"}
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">
          For <span className="font-semibold text-foreground">{labelOf(key)}</span>. Counts walk-in, website, Yango and delivery orders;
          not cancelled, returned, PR or exchange orders.
        </p>
      </form>

      <div className="mt-4">
        <p className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">Saved targets</p>
        {keys.length === 0 ? (
          <p className="rounded-xl border border-dashed px-3 py-5 text-center text-sm text-muted-foreground">No targets yet. Add one above.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {keys.map(k => {
              const counted = countFor(k);
              const { count } = counted;
              const skipped = skippedText(counted);
              const target = targets[k];
              return (
                <li key={k} className={cn("flex items-center gap-3 px-3 py-2.5", k === key && "bg-muted/50")}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{labelOf(k)}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">{datesText(k)}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                        <span><span className="font-bold text-foreground">{count.toLocaleString()}</span>/{target.toLocaleString()}</span>
                        <PercentBadge count={count} target={target} />
                      </span>
                    </div>
                    <ProgressBar count={count} target={target} className="mt-2 h-2.5 w-full" />
                    <p className={cn("mt-1 text-[11px] font-medium", toneOf(count, target).text)}>
                      {count >= target
                        ? `Target reached${count > target ? ` · ${(count - target).toLocaleString()} over` : ""}`
                        : `${(target - count).toLocaleString()} to go`}
                    </p>
                    {skipped && <p className="mt-1 text-[11px] text-muted-foreground">Not counted: {skipped}</p>}
                  </div>
                  <button type="button" onClick={() => choose(k)} title="Change this target" aria-label={`Change the target for ${labelOf(k)}`} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={() => void save(k, null)}
                    title="Delete this target"
                    aria-label={`Delete the target for ${labelOf(k)}`}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:hover:bg-red-950/40"
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
