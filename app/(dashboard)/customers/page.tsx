"use client";

import { paymentPartsLabel } from "@/lib/payments";
import React, { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Search, Users, ChevronRight, Plus, Edit2, X, Calendar, Globe, Trash2,
  ShoppingBag, Wallet, Truck, Tag, Receipt, ClipboardList, ArchiveRestore,
  CalendarClock, CalendarDays, Hourglass, ArrowLeft, Info, Eye, EyeOff,
} from "lucide-react";
import { RecentlyDeletedDialog } from "@/components/orders/RecentlyDeletedDialog";
import { MoveToFutureDialog } from "@/components/orders/MoveToFutureDialog";
import { FutureOrdersTable, futureCounts, useFutureOrders } from "@/components/orders/FutureOrdersTable";
import { ExchangeBadge } from "@/components/orders/ExchangeInfo";
import { awaitingReturn, exchangeOf } from "@/lib/exchange";
import { editedTotal, linesFromSale, linesGoods, linesSignature, OrderItemsEditor, stockChanges, type EditLine } from "@/components/orders/OrderItemsEditor";
import { ItemChangeConfirm } from "@/components/orders/ItemChangeConfirm";
import { PackingListDialog } from "@/components/orders/PackingListDialog";
import { HubEditField, hubChanged, hubOf, serviceOf } from "@/components/orders/HubEditField";
import { VALLEY_LABELS, valleyOf, type CourierArea } from "@/lib/courier";
import { useValleyLocations } from "@/lib/useValleyLocations";
import { toast } from "sonner";
import { updateDeliveryStatuses, updateSaleDetails, bookSaleWithUpaya } from "@/app/actions";
import { cn, formatNPR } from "@/lib/utils";
import { Pulse } from "@/components/shared/Pulse";
import { EmptyState } from "@/components/shared/EmptyState";
import { Modal } from "@/components/shared/Modal";
import { DeleteOrdersDialog } from "@/components/orders/DeleteOrdersDialog";
import { Button } from "@/components/shared/Button";
import { Dropdown } from "@/components/shared/Dropdown";
import { CustomerLabelDialog } from "@/components/shared/CustomerLabelDialog";
import { ReceiptDialog } from "@/components/shared/ReceiptDialog";
import { CourierDialog } from "@/components/shared/CourierDialog";
import { UpayaBatchDialog, type UpayaBatch, type UpayaServices } from "@/components/shared/UpayaBatchDialog";
import { ORDER_COLUMNS, PlaceholderRows } from "@/components/skeletons/placeholders";
import { Pagination, usePagination } from "@/components/shared/Pagination";
import { useResources } from "@/lib/useResources";
import { useCourierAutoRefresh } from "@/lib/useCourierAutoRefresh";
import { resources } from "@/lib/resources";
import { mutate } from "@/lib/mutate";
import { isRideApp, SELF_DELIVERY, isRealOrder, countsAsSale, customerKey, isExchangeOrder, deliveryAddress, DELIVERY_STATUSES, DELIVERY_STYLES, orderRowEdge, sentWithUpaya, SENT_STATUS_BORDER,instantCourierLabel, isPR, itemName, codToCollect, codAmountOf, referralLabel, isFromAd,
  saleRevenue,
} from "@/lib/orders";
import { useUrlState } from "@/lib/useUrlState";
import { useNepalToday } from "@/lib/useNepalToday";
import { useOwnerUnlocked } from "@/lib/ownerLock";
import { useOrderFilters } from "@/lib/useOrderFilters";
import { parseCustomerCode } from "@/lib/customerIdentity";
import { COURIER_FINAL_STATUSES, courierMobile, courierStatusLabel, courierStatusStyle, DOOR_TO_DOOR } from "@/lib/courier";
import { useStoreProfile } from "@/lib/storeProfile";
import { channelOf, upayaSentAt, upayaTotals } from "@/lib/analytics";
import { DateRangeCalendar, shortDay } from "@/components/shared/DateRangeCalendar";
import { OrderTarget, parseTargetKey, targetKeyOf, type TargetCount } from "@/components/orders/OrderTarget";
import type { Sale } from "@/lib/types";
import { formatNepalDate, formatNepalTime, nepalDayStart, nepalParts, nepalStartOfDay, nepalStartOfMonth } from "@/lib/nepalTime";

type DeliveryStatus = "IN_PROCESS" | "DELIVERED" | "RETURN_PROCESS" | "RETURNED" | "CANCELLED";

// The owner's eye on the money figures (revenue, Upaya order value and COD), remembered on this device.
const MONEY_HIDDEN_KEY = "karmify:orders-money-hidden";
const readMoneyHidden = () => {
  try {
    return localStorage.getItem(MONEY_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
};
/** Follows the eye on this page and in other tabs. */
function subscribeMoneyHidden(onChange: () => void) {
  window.addEventListener(MONEY_HIDDEN_KEY, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(MONEY_HIDDEN_KEY, onChange);
    window.removeEventListener("storage", onChange);
  };
}
function toggleMoneyHidden(hidden: boolean) {
  try {
    localStorage.setItem(MONEY_HIDDEN_KEY, hidden ? "0" : "1");
  } catch { /* storage blocked: nothing to remember it in */ }
  window.dispatchEvent(new Event(MONEY_HIDDEN_KEY));
}

const DATE_FILTERS = [
  { value: "all", label: "All Time" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "3days", label: "Last 3 Days" },
  { value: "7days", label: "Last 7 Days" },
  { value: "week", label: "This Week" },
  { value: "30days", label: "Last 30 Days" },
  { value: "month", label: "This Month" },
  { value: "lastmonth", label: "Last Month" },
  { value: "custom", label: "Custom" },
];

const SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "high", label: "Highest total" },
  { value: "low", label: "Lowest total" },
];

/** A filter dropdown, tinted while it's set to something other than its default. */
const filterTrigger = (active: boolean) =>
  cn("py-2 sm:py-1.5 text-xs rounded-lg", active && "border-primary/50 bg-primary/5 font-semibold text-foreground");

/** Phone-like words ("+977 9841-234567") compare by digits, without the country code. */
const phoneDigits = (v: string) => v.replace(/\D/g, "").replace(/^977(?=\d{10}$)/, "");

/**
 * Search: every word typed must appear somewhere in the order (name, phone,
 * address, hub, items, order or customer ID, tracking code), in any order, so
 * "hoodie lalitpur" or "ram 9841" narrow it down. A scanned label's customer
 * code finds exactly that customer.
 */
function searchMatcher(search: string): (sale: Sale) => boolean {
  const code = parseCustomerCode(search);
  if (code) return s => (s.customer?.code ?? "").toLowerCase() === code.toLowerCase();
  // A pasted "+977 98…" keeps its number together without the country code.
  const words = search.replace(/(^|\s)\+?977[\s-]+(?=\d)/g, "$1").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return () => true;
  const cache = new WeakMap<Sale, string>();
  const textOf = (s: Sale) => {
    let text = cache.get(s);
    if (text === undefined) {
      text = [
        s.customerName, s.customerPhone, phoneDigits(s.customerPhone ?? ""), s.customerAltPhone, phoneDigits(s.customerAltPhone ?? ""), s.customerAddress, s.courierAreaTitle,
        s.customer?.code, s.courierTrackingCode, s.invoiceNumber, ...s.items.map(itemName),
      ].filter(Boolean).join(" ").toLowerCase();
      cache.set(s, text);
    }
    return text;
  };
  return s => {
    const text = textOf(s);
    return words.every(w => {
      if (text.includes(w)) return true;
      const digits = /^[\d+\-()]+$/.test(w) ? phoneDigits(w) : "";
      return digits.length >= 3 && text.includes(digits);
    });
  };
}

// Where an order came from, matching the Analytics channels.
const SOURCE_FILTERS = [
  { value: "all", label: "All sources" },
  { value: "waiting", label: "Waiting to send" },
  { value: "upaya", label: "Sent with Upaya" },
  { value: "instant", label: "Sent with Yango" },
  { value: "self", label: "Sent with Self" },
  { value: "website", label: "Website" },
  { value: "pos", label: "Shop (POS)" },
  { value: "store", label: "In store" },
  { value: "pr", label: "PR (given free)" },
  { value: "ad", label: "From an ad" },
  { value: "exchange", label: "Exchanges" },
  { value: "exchange-due", label: "Exchanges due back" },
];

const AREA_FILTERS = [
  { value: "all", label: "Any area" },
  { value: "inside", label: VALLEY_LABELS.inside },
  { value: "outside", label: VALLEY_LABELS.outside },
  { value: "none", label: VALLEY_LABELS.none },
];

const PAYMENT_FILTERS = [
  { value: "all", label: "Any payment" },
  { value: "PAID", label: "Paid" },
  { value: "UNPAID", label: "Unpaid" },
  { value: "PARTIAL", label: "Partly paid" },
];

function matchesSource(sale: Sale, source: string) {
  if (source === "all") return true;
  if (source === "website") return sale.source === "website";
  if (source === "pos") return sale.source !== "website";
  // Same rule as Analytics "Sent with Upaya": booked, and not cancelled there.
  if (source === "upaya") return upayaSentAt(sale) !== null;
  // Orders still to go out: in process and not booked with Upaya (Yango ones included).
  if (source === "waiting") {
    return sale.deliveryStatus === "IN_PROCESS" && upayaSentAt(sale) === null && channelOf(sale) !== "store";
  }
  if (source === "instant") return isRideApp(sale.deliveryVia);
  // Taken to the customer by our own staff.
  if (source === "self") return sale.deliveryVia === SELF_DELIVERY;
  if (source === "pr") return sale.kind === "pr";
  if (source === "ad") return isFromAd(sale.referral);
  // Exchange orders, and the ones whose old items haven't been ticked received yet.
  if (source === "exchange") return exchangeOf(sale) !== null;
  if (source === "exchange-due") return awaitingReturn(sale);
  return channelOf(sale) === "store";
}

type OrderType = "delivery" | "walkin" | "yango" | "self";
const ORDER_TYPES: { value: OrderType; label: string }[] = [
  { value: "delivery", label: "Delivery" },
  { value: "walkin", label: "Walk-in" },
  { value: "yango", label: "Yango" },
  { value: "self", label: "Self" },
];
/** What kind of order it is now, read the same way the POS saves it. */
function orderTypeOf(sale: Sale): OrderType {
  if (sale.deliveryVia === "yango") return "yango";
  // Our own staff delivering, with the money collected at the door.
  if (sale.deliveryVia === SELF_DELIVERY) return "self";
  if (sale.source !== "website" && !sale.customerAddress?.trim() && !((sale.deliveryAmount ?? 0) > 0)) return "walkin";
  return "delivery";
}

/** The rows the orders count leaves out ("6 exchanges", "5 PR"…); empty when every row is a real order. */
function leftOutParts(c: { exchanges: number; pr: number; returned: number; cancelled: number }) {
  return [
    c.exchanges && `${c.exchanges} exchange${c.exchanges === 1 ? "" : "s"}`,
    c.pr && `${c.pr} PR (given free)`,
    c.returned && `${c.returned} returned`,
    c.cancelled && `${c.cancelled} cancelled`,
  ].filter((part): part is string => Boolean(part));
}

/**
 * An (i) beside the orders count: hovering it (or tapping, on a tablet) lists the
 * rows shown that aren't counted as orders, so the numbers add up.
 */
function NotCountedInfo({ parts, note }: { parts: string[]; note?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="group relative flex items-center" onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        onBlur={() => setOpen(false)}
        aria-label={`Not counted as orders: ${parts.join(", ")}`}
        aria-expanded={open}
        className="flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Info size={13} aria-hidden />
      </button>
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute left-0 top-full z-30 mt-1.5 w-max max-w-[16rem] rounded-lg border bg-popover px-3 py-2 text-left text-[11px] text-popover-foreground shadow-lg group-hover:block",
          open ? "block" : "hidden"
        )}
      >
        <span className="mb-1 block font-semibold">Not counted as orders</span>
        {parts.map(part => (
          <span key={part} className="block text-muted-foreground">· {part}</span>
        ))}
        {note && <span className="mt-1.5 block border-t pt-1.5 text-muted-foreground">{note}</span>}
      </span>
    </span>
  );
}

/** The status button for finished exchanges (status Delivered, or Returned once the old items are back). */
const EXCHANGE_RETURNED = "exchange-returned";
/** The status button for finished PR gifts (delivered, or handed over). */
const PR_ORDERS = "pr-orders";
/**
 * Statuses whose button lists every kind of order, exchanges and PR included: what
 * still has to go out, what's coming back, and what was called off. Delivered and
 * Returned list real orders only, with finished exchanges and PR under their own buttons,
 * so every order is under exactly one button and they add up to All.
 */
const ALL_KINDS_STATUSES: ReadonlySet<string> = new Set(["IN_PROCESS", "RETURN_PROCESS", "CANCELLED"]);

const BLANK_EDIT = { customerName: "", customerPhone: "", customerAltPhone: "", customerAddress: "", codAmount: "", deliveryAmount: "", deliveryStatus: "IN_PROCESS" };

/** Whether an order falls in the date filter. Days are Nepal days, whatever the device's clock is set to. */
function isWithinDateFilter(dateStr: string | Date, filter: string, customStart: string, customEnd: string) {
  if (filter === "all") return true;
  const date = new Date(dateStr);
  const now = new Date();
  const day = (offset: number) => nepalStartOfDay(now, offset);
  const today = day(0);

  if (filter === "today") return date >= today;
  if (filter === "yesterday") return date >= day(-1) && date < today;
  if (filter === "3days") return date >= day(-2);
  if (filter === "7days" || filter === "30days") return date >= day(filter === "7days" ? -6 : -29);
  if (filter === "lastmonth") return date >= nepalStartOfMonth(now, -1) && date < nepalStartOfMonth(now);
  // The week starts on Sunday.
  if (filter === "week") return date >= day(-nepalParts(now).weekday);
  if (filter === "month") return date >= nepalStartOfMonth(now);
  if (filter === "custom") {
    if (customStart && date < nepalDayStart(customStart)) return false;
    if (customEnd && date >= nepalStartOfDay(nepalDayStart(customEnd), 1)) return false;
  }
  return true;
}

/**
 * The COD column: what the rider still has to collect, or, once paid, the
 * amount collected with "Paid" under it. Orders paid at the till or by QR
 * have nothing to collect, so they show what was paid and how (Cash or QR).
 */
function CodAmount({ sale }: { sale: Sale }) {
  if (sale.paymentMethod === "COD" && sale.paymentStatus === "PAID") {
    return (
      <span title="Paid: nothing left to collect">
        {codAmountOf(sale) > 0 && <span className="block font-bold text-xs text-muted-foreground">{formatNPR(codAmountOf(sale))}</span>}
        <span className="block text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Paid</span>
      </span>
    );
  }
  if (sale.paymentMethod === "COD") return <span className="font-bold text-xs">{formatNPR(codToCollect(sale))}</span>;
  // PR orders are given free: nothing was paid.
  if (sale.kind === "pr" || !(sale.totalAmount > 0)) return <span className="text-xs text-muted-foreground">—</span>;
  const method = paymentPartsLabel(sale.payments) ?? (sale.paymentMethod === "QR" ? "QR" : "Cash");
  const paid = sale.paymentStatus === "PAID";
  return (
    <span title={`${paid ? "Paid" : "To be paid"} by ${method}: nothing for the rider to collect`}>
      <span className="block font-bold text-xs text-muted-foreground">{formatNPR(sale.totalAmount)}</span>
      <span className={cn("block text-[11px] font-semibold", paid ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400")}>
        {paid ? method : `${method} · unpaid`}
      </span>
    </span>
  );
}

const fieldClass = "w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/20";

export default function CustomersPage() {
  const { sales, loading, refetch } = useResources({ sales: resources.sales });
  const store = useStoreProfile();
  const router = useRouter();

  // A click anywhere on an order row opens that customer, except on the row's own
  // controls (tick box, menus, buttons, links) or menus/dialogs opened from it.
  const openCustomer = (e: React.MouseEvent<HTMLElement>, key: string) => {
    const target = e.target as HTMLElement;
    if (!e.currentTarget.contains(target)) return;
    if (target.closest("a, button, input, select, textarea, label, [role='menu'], [role='listbox'], [role='dialog']")) return;
    if (window.getSelection()?.toString()) return; // selecting text to copy it
    const href = `/customers/${encodeURIComponent(key)}`;
    if (e.ctrlKey || e.metaKey) window.open(href, "_blank");
    else router.push(href);
  };
  const [labelSale, setLabelSale] = useState<Sale | null>(null);
  const [showLabel, setShowLabel] = useState(false);
  const [courierSale, setCourierSale] = useState<Sale | null>(null);
  const [showCourier, setShowCourier] = useState(false);
  // Kept while moving between pages, reset by a reload. Analytics links here
  // with ?source=upaya&filter=custom&from=…&to=…, the search with ?q=….
  const { filters, update: updateFilters, reset: clearFilters } = useOrderFilters();
  const {
    q: search, filter: dateFilter, from: customStart, to: customEnd,
    source: sourceFilter, area: areaFilter, payment: paymentFilter, status: statusFilter, sort,
  } = filters;
  const setSearch = (q: string) => updateFilters({ q });
  const setStatusFilter = (status: string) => updateFilters({ status });
  // Area: inside or outside the Kathmandu valley, by the order's Upaya hub.
  const valleyLive = useValleyLocations();
  // The Future orders button shows them in the table in place of the orders;
  // ?future=1 (from the POS) opens the page that way.
  const [futureParam, setFutureParam] = useUrlState("future");
  const showFuture = futureParam === "1";
  const future = useFutureOrders();
  const futureStats = useMemo(() => futureCounts(future.rows ?? []), [future.rows]);
  const futureTotal = future.rows?.length ?? 0;
  const futureToSend = futureStats.dueNow + futureStats.ready;
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const dateAnchor = useRef<HTMLDivElement>(null);

  const [editing, setEditing] = useState<Sale | null>(null);
  const [showEdit, setShowEdit] = useState(false);
  const [editForm, setEditForm] = useState(BLANK_EDIT);
  const [initialEdit, setInitialEdit] = useState(BLANK_EDIT);
  // The order's items and discount as edited; COD follows the new total until it's typed by hand.
  const [editLines, setEditLines] = useState<EditLine[]>([]);
  const [editDiscount, setEditDiscount] = useState("0");
  const [codTouched, setCodTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  // Asked before saving when items come off or go on the order.
  const [confirmingItems, setConfirmingItems] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // "Send to future": moves the ticked orders to future orders.
  const [moveFutureOpen, setMoveFutureOpen] = useState(false);
  // The last order ticked or unticked, where a Shift-click range starts.
  const selectAnchor = useRef<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // The ticked orders, frozen when Delete is pressed (the box may add the customer's other orders).
  const [toDelete, setToDelete] = useState<Sale[]>([]);
  const [bulkUpdating, setBulkUpdating] = useState(false);
  // Orders whose status is being changed from their row's status menu.
  const [statusSaving, setStatusSaving] = useState<Set<string>>(() => new Set());
  const [bulkLabelsOpen, setBulkLabelsOpen] = useState(false);
  const [packingOpen, setPackingOpen] = useState(false);
  const [editHub, setEditHub] = useState<CourierArea | null>(null);
  const [editService, setEditService] = useState<number>(3);
  const [editType, setEditType] = useState<OrderType>("delivery");
  const [trashOpen, setTrashOpen] = useState(false);
  // Receipts to print: one order's (row button) or the ticked ones (bulk).
  const [receiptSales, setReceiptSales] = useState<Sale[]>([]);
  // Bulk "Send to Upaya": the ticked orders that can go, and the rest with why not.
  const [upayaBatch, setUpayaBatch] = useState<UpayaBatch | null>(null);
  const [sendingUpaya, setSendingUpaya] = useState(false);

  // With "Sent with Upaya" the dates mean the day it was sent, not the day it was ordered.
  const byUpayaSend = sourceFilter === "upaya";
  const dateOf = useCallback((s: Sale) => (byUpayaSend ? upayaSentAt(s) ?? s.createdAt : s.createdAt), [byUpayaSend]);

  // With "All sources", Delivered and Returned list real orders only: finished exchanges
  // and PR gifts have their own buttons. All, In Process, Return Process and Cancelled
  // list every kind (see ALL_KINDS_STATUSES), and a search still finds them all.
  const hideSwapsAndPR = sourceFilter === "all" && !search.trim();
  // Changes at Nepal midnight, so "Today" and the other date filters move on when the page stays open overnight.
  const nepalDay = useNepalToday();
  // Everything except the status, so each status chip can show its own count. Finished
  // exchanges (handed over or delivered, or their old items brought back: Delivered or
  // Returned) are kept apart for their own "Exchange Returned" button.
  const { allRows, beforeStatus, exchangesBack, prOrders } = useMemo(() => {
    const matches = searchMatcher(search);
    const rows = sales.filter(s =>
      matches(s) &&
      isWithinDateFilter(dateOf(s), dateFilter, customStart, customEnd) &&
      matchesSource(s, sourceFilter) &&
      (areaFilter === "all" || valleyOf(s, valleyLive) === areaFilter) &&
      (paymentFilter === "all" || s.paymentStatus === paymentFilter)
    );
    // Newest/oldest go by the date the filters use (with "Sent with Upaya", the day it was sent).
    const time = (s: Sale) => new Date(dateOf(s)).getTime();
    const by: Record<string, (a: Sale, b: Sale) => number> = {
      newest: (a, b) => time(b) - time(a),
      oldest: (a, b) => time(a) - time(b),
      high: (a, b) => b.totalAmount - a.totalAmount || time(b) - time(a),
      low: (a, b) => a.totalAmount - b.totalAmount || time(b) - time(a),
    };
    rows.sort(by[sort] ?? by.newest);
    return {
      allRows: rows,
      beforeStatus: hideSwapsAndPR ? rows.filter(s => !isExchangeOrder(s) && !isPR(s)) : rows,
      exchangesBack: rows.filter(s => isExchangeOrder(s) && (s.deliveryStatus === "RETURNED" || s.deliveryStatus === "DELIVERED")),
      // Finished PR gifts for the PR button (one being sent or coming back is under that status).
      prOrders: rows.filter(s => isPR(s) && !ALL_KINDS_STATUSES.has(s.deliveryStatus)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nepalDay: recompute when the Nepal day changes
  }, [sales, search, dateFilter, customStart, customEnd, sourceFilter, areaFilter, valleyLive, paymentFilter, sort, dateOf, hideSwapsAndPR, nepalDay]);

  // Each status button counts the rows it shows (with "All sources", real orders only).
  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>([["all", allRows.length]]);
    for (const s of beforeStatus) counts.set(s.deliveryStatus, (counts.get(s.deliveryStatus) ?? 0) + 1);
    // In Process, Return Process and Cancelled list every kind of order, exchanges and PR included.
    for (const status of ALL_KINDS_STATUSES) counts.set(status, allRows.filter(s => s.deliveryStatus === status).length);
    counts.set(EXCHANGE_RETURNED, exchangesBack.length);
    counts.set(PR_ORDERS, prOrders.length);
    return counts;
  }, [allRows, beforeStatus, exchangesBack, prOrders]);

  const filtered = useMemo(
    () => (statusFilter === "all" ? allRows
      : ALL_KINDS_STATUSES.has(statusFilter) ? allRows.filter(s => s.deliveryStatus === statusFilter)
      : statusFilter === EXCHANGE_RETURNED ? exchangesBack
      : statusFilter === PR_ORDERS ? prOrders
      : beforeStatus.filter(s => s.deliveryStatus === statusFilter)),
    [allRows, beforeStatus, exchangesBack, prOrders, statusFilter]
  );
  // How many filters differ from the defaults (the search counts as one).
  const activeCount = [
    search.trim() !== "", dateFilter !== "all", sourceFilter !== "all", areaFilter !== "all",
    paymentFilter !== "all", statusFilter !== "all", sort !== "newest",
  ].filter(Boolean).length;
  const customLabel = customStart
    ? customStart === customEnd || !customEnd ? shortDay(customStart) : `${shortDay(customStart)} – ${shortDay(customEnd)}`
    : "Pick dates";

  const pager = usePagination(filtered, "customers");
  const displayed = pager.visible;
  const tableScroll = useRef<HTMLDivElement>(null);
  const toListTop = () => {
    const box = tableScroll.current;
    if (!box) return;
    if (box.scrollHeight > box.clientHeight) box.scrollTo({ top: 0 });
    else box.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const goToPage = (p: number) => {
    pager.setPage(p);
    toListTop();
  };
  const changePageSize = (size: number) => {
    pager.setPageSize(size);
    toListTop();
  };

  // Only rows currently on screen count as selected, so changing a filter can
  // never leave hidden orders queued for deletion.
  const selectedVisible = useMemo(() => displayed.filter(s => selectedIds.has(s.id)), [displayed, selectedIds]);
  const allVisibleSelected = displayed.length > 0 && selectedVisible.length === displayed.length;

  // Sent with Upaya: the same three numbers Analytics shows for these days.
  // The owner unlocked Dashboard & Analytics on this device; elsewhere it's staff.
  const ownerUnlocked = useOwnerUnlocked();
  const moneyHidden = useSyncExternalStore(subscribeMoneyHidden, readMoneyHidden, () => false);
  const upayaSummary = useMemo(() => (byUpayaSend ? upayaTotals(filtered) : null), [byUpayaSend, filtered]);
  const summary = useMemo(() => ({
    // Real orders only: not cancelled, returned, PR or exchanges (exchanges are in the revenue,
    // but aren't more orders). The same count the order targets use.
    orders: filtered.filter(isRealOrder).length,
    // The rows left out, listed beside the count so it adds up to the rows shown.
    exchanges: filtered.filter(isExchangeOrder).length,
    cancelled: filtered.filter(s => !isExchangeOrder(s) && s.deliveryStatus === "CANCELLED").length,
    pr: filtered.filter(s => !isExchangeOrder(s) && s.deliveryStatus !== "CANCELLED" && isPR(s)).length,
    returned: filtered.filter(s => !isExchangeOrder(s) && !isPR(s) && (s.deliveryStatus === "RETURNED" || s.deliveryStatus === "RETURN_PROCESS")).length,
    revenue: filtered.filter(countsAsSale).reduce((total, s) => total + saleRevenue(s), 0),
    pending: filtered.filter(s => s.deliveryStatus === "IN_PROCESS" || s.deliveryStatus === "RETURN_PROCESS").length,
    unpaid: filtered.filter(s => countsAsSale(s) && s.paymentStatus !== "PAID").length,
  }), [filtered]);

  // Order targets: orders placed in a target's dates, whatever the other filters. Every
  // kind counts (walk-in, website, Yango, delivery); cancelled, returned (or on the
  // way back), PR and exchange orders don't. The ones left out are counted too, so the
  // target can say why it's lower than the orders count above it.
  const countForTarget = useCallback((key: string): TargetCount => {
    const { filter, start, end } = parseTargetKey(key);
    const c: TargetCount = { count: 0, cancelled: 0, returned: 0, pr: 0 };
    for (const s of sales) {
      if (isExchangeOrder(s) || !isWithinDateFilter(s.createdAt, filter, start, end)) continue;
      if (s.deliveryStatus === "CANCELLED") c.cancelled += 1;
      else if (isPR(s)) c.pr += 1;
      else if (s.deliveryStatus === "RETURNED" || s.deliveryStatus === "RETURN_PROCESS") c.returned += 1;
      else c.count += 1;
    }
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nepalDay: recompute when the Nepal day changes
  }, [sales, nepalDay]);

  // Scanning a label into the search box opens that customer.
  function onSearchKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape" && search) {
      setSearch("");
      return;
    }
    const code = e.key === "Enter" ? parseCustomerCode(search) : null;
    if (code) router.push(`/customers/${code}`);
  }

  function openLabel(sale: Sale) {
    setLabelSale(sale);
    setShowLabel(true);
  }

  function openCourier(sale: Sale) {
    setCourierSale(sale);
    setShowCourier(true);
  }

  /**
   * Ticks or unticks one order. With Shift held, every order between the last
   * one clicked and this one gets the same tick (like a file list or Gmail).
   */
  function toggleSelected(id: string, shiftKey = false) {
    const anchor = selectAnchor.current;
    selectAnchor.current = id;
    const checking = !selectedIds.has(id);
    const from = anchor ? displayed.findIndex(s => s.id === anchor) : -1;
    const to = displayed.findIndex(s => s.id === id);

    setSelectedIds(prev => {
      const next = new Set(prev);
      const ids = shiftKey && from !== -1 && to !== -1
        ? displayed.slice(Math.min(from, to), Math.max(from, to) + 1).map(s => s.id)
        : [id];
      for (const rowId of ids) {
        if (checking) next.add(rowId);
        else next.delete(rowId);
      }
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds(allVisibleSelected ? new Set() : new Set(displayed.map(s => s.id)));
  }

  /** One order's status, changed from the status menu in its row (COD payment follows it, as in Edit). */
  async function changeRowStatus(sale: Sale, status: string) {
    if (status === sale.deliveryStatus) return;
    const label = DELIVERY_STATUSES.find(d => d.value === status)?.label ?? status;
    setStatusSaving(prev => new Set(prev).add(sale.id));
    const result = await mutate(() => updateSaleDetails(sale.id, { deliveryStatus: status as DeliveryStatus }), {
      success: `${sale.invoiceNumber} marked ${label}.`,
    });
    if (result.ok) await refetch();
    setStatusSaving(prev => {
      const next = new Set(prev);
      next.delete(sale.id);
      return next;
    });
  }

  async function applyBulkStatus(status: string) {
    const ids = selectedVisible.map(s => s.id);
    setBulkUpdating(true);
    const result = await mutate(() => updateDeliveryStatuses(ids, status as DeliveryStatus), {
      success: data => `Updated ${data.updated} order${data.updated === 1 ? "" : "s"}.`,
    });
    setBulkUpdating(false);
    if (!result.ok) return;
    setSelectedIds(new Set());
    await refetch();
  }

  /** Sorts the ticked orders into ones Upaya can take now and ones it can't (with the reason). */
  function askBulkUpaya() {
    const ready: Sale[] = [];
    const skipped: { sale: Sale; reason: string }[] = [];
    for (const sale of selectedVisible) {
      const withUpaya = Boolean(sale.courierTrackingCode) && sale.courierStatus !== "cancelled";
      const reason = withUpaya
        ? "already with Upaya"
        : sale.deliveryVia
          ? `sent with ${instantCourierLabel(sale.deliveryVia) ?? "a ride app"}`
        : sale.deliveryStatus !== "IN_PROCESS"
          ? "not in process"
          : !sale.courierAreaId
            ? "no hub location: choose one with its truck button"
            : !courierMobile(sale.customerPhone)
              ? "phone isn't a 10-digit mobile"
              : null;
      if (reason) skipped.push({ sale, reason });
      else ready.push(sale);
    }
    setUpayaBatch({ ready, skipped });
  }

  /** Books the ready orders one after another, so Upaya isn't flooded and each gets its own answer. */
  async function sendBatchToUpaya(services: UpayaServices) {
    const batch = upayaBatch;
    if (!batch || batch.ready.length === 0) return;
    setUpayaBatch(null);
    setSendingUpaya(true);
    const total = batch.ready.length;
    const toastId = toast.loading(`Sending 1 of ${total} to Upaya…`);
    let booked = 0;
    const failed: string[] = [];
    for (const [i, sale] of batch.ready.entries()) {
      toast.loading(`Sending ${i + 1} of ${total} to Upaya…`, { id: toastId });
      const result = await bookSaleWithUpaya(sale.id, services[sale.id] ?? sale.courierServiceId ?? DOOR_TO_DOOR).catch(() => null);
      if (result?.ok) booked += 1;
      else failed.push(`${sale.invoiceNumber} (${result && !result.ok ? result.message : "no connection"})`);
      if (i < total - 1) await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (failed.length) {
      toast.error(
        `Booked ${booked} of ${total} with Upaya. Not booked: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? ` and ${failed.length - 3} more` : ""}.`,
        { id: toastId, duration: 12000 }
      );
    } else {
      toast.success(`Booked ${booked} order${booked === 1 ? "" : "s"} with Upaya.`, { id: toastId });
    }
    setSendingUpaya(false);
    setSelectedIds(new Set());
    await refetch();
  }

  function askBulkDelete() {
    setToDelete(selectedVisible);
    setConfirmOpen(true);
  }

  async function afterBulkDelete() {
    setSelectedIds(new Set());
    await refetch();
  }

  function startEdit(sale: Sale) {
    const next = {
      customerName: sale.customerName ?? "",
      customerPhone: sale.customerPhone ?? "",
      customerAltPhone: sale.customerAltPhone ?? "",
      customerAddress: sale.customerAddress ?? "",
      // Cash at the till or QR: nothing to collect, so no COD amount is suggested.
      codAmount: String(codToCollect(sale)),
      deliveryAmount: String(sale.deliveryAmount ?? 0),
      deliveryStatus: sale.deliveryStatus ?? "IN_PROCESS",
    };
    setEditing(sale);
    setEditHub(hubOf(sale));
    setEditService(serviceOf(sale));
    setEditType(orderTypeOf(sale));
    setEditForm(next);
    setInitialEdit(next);
    setEditLines(linesFromSale(sale));
    setEditDiscount(String(sale.discount ?? 0));
    setCodTouched(false);
    setShowEdit(true);
  }


  /**
   * COD follows the order total plus delivery: it moves by the same amount they
   * moved from the saved order, until it's typed by hand.
   */
  function followCod(f: typeof BLANK_EDIT, lines: EditLine[], discount: string): typeof BLANK_EDIT {
    if (!editing || codTouched || editing.paymentMethod !== "COD" || editing.paymentStatus === "PAID" || editing.kind === "pr") return f;
    const total = itemsAreEdited(lines, discount) ? editedTotal(editing, lines, discount) : editing.totalAmount;
    const moved = total + (parseFloat(f.deliveryAmount) || 0) - editing.totalAmount - (editing.deliveryAmount ?? 0);
    const cod = Math.max(0, (parseFloat(initialEdit.codAmount) || 0) + moved);
    return { ...f, codAmount: String(Math.round(cod * 100) / 100) };
  }

  const itemsAreEdited = (lines: EditLine[], discount: string) => editing !== null && (
    linesSignature(lines) !== linesSignature(linesFromSale(editing)) || (parseFloat(discount) || 0) !== (editing.discount ?? 0)
  );

  /** New items or discount: the COD to collect follows the new total. */
  function changeItems(lines: EditLine[], discount: string) {
    setEditLines(lines);
    setEditDiscount(discount);
    setEditForm(f => followCod(f, lines, discount));
  }

  /** A new delivery charge, typed or from Upaya's price for a new hub: COD follows. */
  function changeDelivery(value: string) {
    setEditForm(f => followCod({ ...f, deliveryAmount: value }, editLines, editDiscount));
  }

  const itemsChanged = itemsAreEdited(editLines, editDiscount);
  const itemChanges = editing && itemsChanged ? stockChanges(editing, editLines) : { removed: [], added: [] };

  /** Checks the form, then asks first when items come off or go on the order. */
  function saveEdit() {
    if (!editing) return;
    if (!editForm.customerName.trim() && !editForm.customerPhone.trim()) {
      toast.error("Enter a customer name or phone number.");
      return;
    }
    if (editType === "delivery" && orderTypeOf(editing) !== "delivery" && !editForm.customerAddress.trim()) {
      toast.error("Enter the delivery address.");
      return;
    }
    if (editType === "self" && orderTypeOf(editing) !== "self") {
      // Our staff need to know where to go and whom to call.
      if (!editForm.customerPhone.trim()) return void toast.error("Phone number is required for Self delivery.");
      if (!editForm.customerAddress.trim()) return void toast.error("Delivery address is required for Self delivery.");
    }
    if (itemsChanged && editing.kind !== "pr" && (parseFloat(editDiscount) || 0) > linesGoods(editLines)) {
      toast.error("The discount is more than the items are worth.");
      return;
    }
    if (itemChanges.removed.length > 0 || itemChanges.added.length > 0) {
      setConfirmingItems(true);
      return;
    }
    return commitEdit(false);
  }

  async function commitEdit(putBackRemoved: boolean) {
    if (!editing) return;
    setSaving(true);
    const result = await mutate(
      () => updateSaleDetails(editing.id, {
        // Items only when changed: saving moves stock by the difference.
        ...(itemsChanged && {
          items: editLines.map(l => ({ itemId: l.itemId, productId: l.productId, variantId: l.variantId, quantity: l.quantity, unitPrice: l.unitPrice })),
          discount: Math.max(0, parseFloat(editDiscount) || 0),
          putBackRemoved,
        }),
        customerName: editForm.customerName,
        customerPhone: editForm.customerPhone,
        customerAltPhone: editForm.customerAltPhone,
        customerAddress: editForm.customerAddress,
        // Only amounts that were changed are saved, so fixing a name can't rewrite them.
        ...(editForm.codAmount !== initialEdit.codAmount && { codAmount: parseFloat(editForm.codAmount) || 0 }),
        ...(editForm.deliveryAmount !== initialEdit.deliveryAmount && { deliveryAmount: parseFloat(editForm.deliveryAmount) || 0 }),
        deliveryStatus: editForm.deliveryStatus as DeliveryStatus,
        ...(editType !== orderTypeOf(editing) && { orderType: editType }),
        ...(editService !== serviceOf(editing) && { courierServiceId: editService }),
        ...(hubChanged(editing, editHub) && { courierArea: editHub ? { areaId: editHub.areaId, locationId: editHub.locationId, title: editHub.title } : null }),
      }),
      { success: `${editing.invoiceNumber} updated.` }
    );
    if (result.ok) {
      setShowEdit(false);
      await refetch();
    }
    setSaving(false);
    // Failed or not, back to the form: a stock error is fixed there.
    setConfirmingItems(false);
  }

  const setField = (field: keyof typeof BLANK_EDIT) => (e: React.ChangeEvent<HTMLInputElement>) => {
    if (field === "codAmount") setCodTouched(true);
    setEditForm(f => ({ ...f, [field]: e.target.value }));
  };

  const hasOpenShipments = sales.some(s => s.courierTrackingCode && !COURIER_FINAL_STATUSES.includes(s.courierStatus ?? ""));
  // Upaya statuses update in the list on their own, without opening each order's tracking popup.
  useCourierAutoRefresh(hasOpenShipments, () => refetch({ quiet: true }));
  const iconButton = "w-8 h-8 flex items-center justify-center rounded-lg border border-border hover:bg-muted transition-colors";
  // Phones: bigger, for fingers.
  const phoneIconButton = "w-9 h-9 flex items-center justify-center rounded-lg border border-border bg-background hover:bg-muted active:scale-95 transition";
  // Opaque and sticky, with its bottom line drawn as a shadow (borders don't stick with the cell).
  const stickyTh = "sticky top-0 z-10 bg-muted shadow-[inset_0_-1px_0_hsl(var(--border))]";
  const th = cn(stickyTh, "text-left text-[11px] font-bold uppercase tracking-wider text-muted-foreground px-5 py-3");

  return (
<>
      {/* On laptops the page fills the screen down to just above its bottom edge (reaching into the room
          the layout keeps for the dock, which is small there) and only the orders table scrolls. */}
      <div className="space-y-3 animate-fade-in lg:flex lg:h-[calc(100%+4.75rem)] lg:-mb-[4.75rem] lg:flex-col lg:space-y-0 lg:gap-3">
      {/* Title with a one-line summary of what's shown, and the page actions */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-extrabold tracking-tight">Customers &amp; Orders</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
            {(showFuture
              ? [
                  { label: futureTotal === 1 ? "future order" : "future orders", val: futureTotal.toLocaleString(), icon: CalendarClock },
                  { label: "to send now", val: futureToSend.toLocaleString(), icon: Truck },
                  { label: "on a later date", val: futureStats.later.toLocaleString(), icon: CalendarDays },
                  { label: "waiting for stock", val: futureStats.waiting.toLocaleString(), icon: Hourglass },
                  { label: "order value", val: formatNPR(futureStats.value), icon: Wallet, money: true },
                ]
              : upayaSummary
              ? [
                  { label: upayaSummary.parcels === 1 ? "parcel sent with Upaya" : "parcels sent with Upaya", val: upayaSummary.parcels.toLocaleString(), icon: Truck },
                  { label: "order value sent", val: formatNPR(upayaSummary.value), icon: Wallet, money: true },
                  { label: "COD for Upaya to collect", val: formatNPR(upayaSummary.cod), icon: Receipt, money: true },
                ]
              : [
                  // With Exchanges or PR picked as the source, the first number counts those.
                  sourceFilter === "exchange" || sourceFilter === "exchange-due" || statusFilter === EXCHANGE_RETURNED
                    ? { label: summary.exchanges === 1 ? "exchange" : "exchanges", val: summary.exchanges.toLocaleString(), icon: ShoppingBag }
                    : sourceFilter === "pr" || statusFilter === PR_ORDERS
                    ? { label: summary.pr === 1 ? "PR order" : "PR orders", val: summary.pr.toLocaleString(), icon: ShoppingBag }
                    : {
                        label: summary.orders === 1 ? "order" : "orders",
                        val: summary.orders.toLocaleString(),
                        icon: ShoppingBag,
                        notCounted: leftOutParts(summary),
                      },
                  { label: "revenue", val: formatNPR(summary.revenue), icon: Wallet, money: true },
                  { label: "to deliver", val: summary.pending.toLocaleString(), icon: Truck },
                  { label: "unpaid", val: summary.unpaid.toLocaleString(), icon: Receipt },
                ]
            // Money totals are for the owner: staff (Dashboard not unlocked here) see only the counts.
            ).filter(stat => ownerUnlocked || !("money" in stat)).map((stat, i, shown) => (
              <span key={stat.label} className="flex items-center gap-1.5 whitespace-nowrap">
                <stat.icon size={13} aria-hidden />
                {(showFuture ? future.rows === null : loading) ? <Pulse className="h-3.5 w-10" /> : <span className="font-bold text-foreground tabular-nums">{"money" in stat && moneyHidden ? "Rs ••••••" : stat.val}</span>}
                {stat.label}
                {/* One eye, after the first money figure, hides or shows them all. */}
                {"money" in stat && shown.findIndex(s => "money" in s) === i && (
                  <button
                    type="button"
                    onClick={() => toggleMoneyHidden(moneyHidden)}
                    aria-label={moneyHidden ? "Show revenue" : "Hide revenue"}
                    aria-pressed={moneyHidden}
                    title={moneyHidden ? "Show revenue" : "Hide revenue"}
                    className="-my-1 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {moneyHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                )}
                {"notCounted" in stat && stat.notCounted && stat.notCounted.length > 0 && !loading && (
                  <NotCountedInfo
                    parts={stat.notCounted}
                    note={hideSwapsAndPR && statusFilter !== "all" ? "Exchanges and PR orders have their own buttons." : undefined}
                  />
                )}
              </span>
            ))}
            {/* The order target for the picked dates (today's on All Time), after "unpaid"; not with future orders or Upaya's send dates. */}
            {!showFuture && !upayaSummary && (
              <OrderTarget currentKey={targetKeyOf(dateFilter, customStart, customEnd)} countFor={countForTarget} loading={loading} />
            )}
          </div>
        </div>
        {/* The buttons keep one row on laptops; the summary beside the title wraps instead. */}
        <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto xl:shrink-0">
          {/* On phones the less-used buttons are icons only, so the actions fit on one row. */}
          <Button
            variant="secondary"
            onClick={() => setFutureParam(showFuture ? "" : "1")}
            aria-pressed={showFuture}
            title={showFuture ? "Back to the orders" : "Orders to send later: waiting for stock, or for the customer's date"}
            className={cn(
              "relative w-10 flex-none px-0 py-2 rounded-lg text-[13px] whitespace-nowrap sm:w-auto sm:px-3",
              showFuture && "border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-50 dark:hover:bg-amber-950/60"
            )}
          >
            {/* Read out on phones too, where only the icon shows: "Future orders 5". */}
            <CalendarClock size={14} aria-hidden /> <span className="sr-only sm:not-sr-only">Future orders</span>
            {futureTotal > 0 && (
              <span
                className={cn(
                  // A corner badge on phones (icon only), a count pill beside the words from sm up.
                  "absolute -right-1.5 -top-1.5 min-w-4.5 rounded-full px-1 text-[10px] font-extrabold leading-4.5 tabular-nums sm:static sm:min-w-0 sm:px-1.5 sm:text-[11px] sm:leading-4",
                  futureToSend > 0 ? "bg-amber-500 text-white dark:bg-amber-500 dark:text-amber-950" : "bg-muted-foreground/15 text-foreground"
                )}
                title={futureToSend > 0 ? `${futureToSend} to send now` : undefined}
              >
                {futureTotal}
              </span>
            )}
          </Button>
          <Button variant="secondary" onClick={() => setTrashOpen(true)} aria-label="Recently deleted" className="w-10 flex-none px-0 py-2 rounded-lg text-[13px] whitespace-nowrap sm:w-auto sm:px-3" title="Orders deleted in the last 30 days">
            <ArchiveRestore size={14} /> <span className="hidden sm:inline">Recently deleted</span>
          </Button>
          <Link
            href="/sales"
            className="flex items-center justify-center gap-1.5 flex-1 sm:flex-none px-3.5 py-2 text-[13px] font-semibold bg-primary text-primary-foreground rounded-lg shadow-sm shadow-primary/20 hover:bg-primary/90 transition-colors whitespace-nowrap"
          >
            <Plus size={14} /> New Order
          </Link>
        </div>
      </div>

      {/* Search: its own row, the full width */}
      <div className="relative w-full shrink-0">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={onSearchKeyDown}
          placeholder="Name, phone, address, item, order ID…"
          title="Every word must match: try “hoodie lalitpur” or “ram 9841”. Searches name, phone, address, hub, items, order and customer ID, and tracking code."
          aria-label="Search orders"
          className={cn(
            "w-full pl-8.5 py-2 rounded-lg border bg-background text-[13px] focus:outline-none focus:ring-2 focus:ring-primary/20",
            search ? "pr-8 border-primary/50" : "pr-3 border-border"
          )}
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch("")}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Future orders in the table: the order filters don't apply, so a note and the way back sit in their place */}
      {showFuture ? (
        <div className="flex shrink-0 flex-col gap-2 rounded-xl border border-amber-200/80 bg-amber-50/50 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/50 dark:bg-amber-950/15">
          <p className="flex items-start gap-2 text-xs text-amber-950 dark:text-amber-50">
            <CalendarClock size={14} className="mt-px shrink-0 text-amber-700 dark:text-amber-400" />
            <span>
              <span className="font-bold">Future orders.</span> Sent later, and not counted in sales until you move them to orders.
            </span>
          </p>
          <button
            type="button"
            onClick={() => setFutureParam("")}
            className="flex shrink-0 items-center gap-1.5 self-start rounded-lg px-2 py-1.5 text-xs font-semibold text-foreground hover:bg-amber-100 sm:self-auto dark:hover:bg-amber-900/40"
          >
            <ArrowLeft size={13} /> Back to orders
          </button>
        </div>
      ) : (
      /* Filters: a status switch with counts, then date, source and payment */
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div role="group" aria-label="Delivery status" className="flex max-w-full items-center gap-0.5 self-start overflow-x-auto rounded-xl border border-border/70 bg-muted/70 p-1">
          {[
            { value: "all", label: "All" },
            ...DELIVERY_STATUSES.filter(st => st.value !== "CANCELLED").flatMap(st =>
              // Beside Returned: finished exchanges, while Delivered and Returned leave them out.
              // (With another source picked, or a search, every button lists every kind.)
              st.value === "RETURNED" && hideSwapsAndPR
                ? [st, { value: EXCHANGE_RETURNED, label: "Exchange Returned" }]
                : [st]
            ),
            // Then finished PR gifts, likewise.
            ...(hideSwapsAndPR ? [{ value: PR_ORDERS, label: "PR" }] : []),
            // Cancelled comes last.
            ...DELIVERY_STATUSES.filter(st => st.value === "CANCELLED"),
          ].map(st => {
            const count = statusCounts.get(st.value) ?? 0;
            const active = statusFilter === st.value;
            return (
              <button
                key={st.value}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(st.value)}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-2 sm:py-1 text-xs font-semibold transition-all whitespace-nowrap",
                  active ? "bg-card text-foreground shadow-sm ring-1 ring-border/60" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {st.label}
                <span className={cn("text-[11px] font-bold tabular-nums", active ? "text-primary" : "text-muted-foreground")}>{count}</span>
              </button>
            );
          })}
        </div>
        <div className="-mx-3 flex items-center gap-1.5 overflow-x-auto px-3 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
          <div ref={dateAnchor} className="flex shrink-0 items-center gap-1.5">
            <Dropdown
              searchable={false}
              aria-label="Date"
              value={dateFilter}
              onChange={v => {
                updateFilters({ filter: v });
                if (v === "custom") setDatePickerOpen(true);
              }}
              options={DATE_FILTERS}
              className="w-32"
              triggerClassName={filterTrigger(dateFilter !== "all")}
            />
            {dateFilter === "custom" && (
              <button type="button" onClick={() => setDatePickerOpen(o => !o)} className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted whitespace-nowrap">
                <Calendar size={13} /> {customLabel}
              </button>
            )}
          </div>
          <Dropdown searchable={false} aria-label="Source" value={sourceFilter} onChange={v => updateFilters({ source: v })} options={SOURCE_FILTERS} className="w-36 shrink-0" triggerClassName={filterTrigger(sourceFilter !== "all")} />
          <Dropdown searchable={false} aria-label="Area" value={areaFilter} onChange={v => updateFilters({ area: v })} options={AREA_FILTERS} className="w-36 shrink-0" triggerClassName={filterTrigger(areaFilter !== "all")} />
          <Dropdown searchable={false} aria-label="Payment" value={paymentFilter} onChange={v => updateFilters({ payment: v })} options={PAYMENT_FILTERS} className="w-32 shrink-0" triggerClassName={filterTrigger(paymentFilter !== "all")} />
          <Dropdown searchable={false} aria-label="Sort" value={sort} onChange={v => updateFilters({ sort: v })} options={SORT_OPTIONS} className="w-36 shrink-0" triggerClassName={filterTrigger(sort !== "newest")} />
          {activeCount > 0 && (
            <button
              type="button"
              onClick={clearFilters}
              title="Clear the search, every filter and the sort"
              className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground whitespace-nowrap"
            >
              <X size={12} /> Clear all
              <span className="rounded-full bg-primary/10 px-1.5 text-[11px] font-bold tabular-nums text-primary">{activeCount}</span>
            </button>
          )}
        </div>
        {datePickerOpen && (
          <DateRangeCalendar
            open={datePickerOpen}
            onClose={() => setDatePickerOpen(false)}
            anchorRef={dateAnchor}
            initialStart={customStart || undefined}
            initialEnd={customEnd || undefined}
            onApply={(start, end) => {
              updateFilters({ from: start, to: end, filter: "custom" });
              setDatePickerOpen(false);
            }}
          />
        )}
      </div>
      )}

      {/* Bulk actions on phones: float above the tab bar, so they're in reach
          wherever you are in the list. One row that scrolls sideways. */}
      {!showFuture && selectedVisible.length > 0 && (
        <div
          className="md:hidden fixed inset-x-2 z-20 rounded-2xl border border-border/80 bg-card/95 p-2 shadow-xl shadow-black/10 backdrop-blur-xl animate-fade-in"
          style={{ bottom: "calc(max(0.5rem, env(safe-area-inset-bottom)) + 4.75rem)" }}
        >
          <div className="flex items-center justify-between gap-2 px-1.5 pb-1.5">
            <span className="text-xs font-bold text-foreground">
              {selectedVisible.length} order{selectedVisible.length > 1 ? "s" : ""} selected
            </span>
            <button type="button" onClick={() => setSelectedIds(new Set())} className="h-8 rounded-lg px-2.5 text-xs font-semibold text-muted-foreground hover:bg-muted">
              Clear
            </button>
          </div>
          <div className="-mx-2 flex items-center gap-1.5 overflow-x-auto px-2 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <Dropdown
              aria-label="Set delivery status for selected orders"
              value=""
              onChange={applyBulkStatus}
              disabled={bulkUpdating}
              placeholder={bulkUpdating ? "Updating…" : "Set status…"}
              options={DELIVERY_STATUSES}
              className="w-36 shrink-0"
              triggerClassName="h-10 px-3 text-xs rounded-xl"
            />
            <Button variant="secondary" onClick={askBulkUpaya} disabled={sendingUpaya} className="h-10 shrink-0 whitespace-nowrap px-3 text-xs rounded-xl">
              <Truck size={14} /> {sendingUpaya ? "Sending…" : "Send to Upaya"}
            </Button>
            <Button variant="secondary" onClick={() => setBulkLabelsOpen(true)} className="h-10 shrink-0 whitespace-nowrap px-3 text-xs rounded-xl">
              <Tag size={14} /> Labels
            </Button>
            <Button variant="secondary" onClick={() => setReceiptSales(selectedVisible)} className="h-10 shrink-0 whitespace-nowrap px-3 text-xs rounded-xl">
              <Receipt size={14} /> Receipts
            </Button>
            <Button variant="secondary" onClick={() => setPackingOpen(true)} className="h-10 shrink-0 whitespace-nowrap px-3 text-xs rounded-xl">
              <ClipboardList size={14} /> Packing list
            </Button>
            <Button variant="secondary" onClick={() => setMoveFutureOpen(true)} className="h-10 shrink-0 whitespace-nowrap px-3 text-xs rounded-xl">
              <CalendarClock size={14} /> Send to future
            </Button>
            <Button variant="danger" onClick={askBulkDelete} className="h-10 shrink-0 whitespace-nowrap px-3 text-xs rounded-xl">
              <Trash2 size={14} /> Delete
            </Button>
          </div>
        </div>
      )}

      {/* Bulk action bar (tablet and up; phones get the floating one above) */}
      {!showFuture && selectedVisible.length > 0 && (
        <div className="hidden md:flex flex-wrap items-center justify-between gap-3 bg-card border border-border/80 rounded-2xl shadow-sm px-5 py-3 animate-fade-in">
          <span className="text-xs font-semibold text-muted-foreground">
            {selectedVisible.length} order{selectedVisible.length > 1 ? "s" : ""} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Dropdown
              aria-label="Set delivery status for selected orders"
              value=""
              onChange={applyBulkStatus}
              disabled={bulkUpdating}
              placeholder={bulkUpdating ? "Updating…" : "Set status…"}
              options={DELIVERY_STATUSES}
              className="w-36"
              triggerClassName="px-3 py-1.5 text-xs rounded-lg"
            />
            <Button variant="secondary" onClick={() => setPackingOpen(true)} className="px-3 py-1.5 text-xs rounded-lg">
              <ClipboardList size={13} /> Packing list
            </Button>
            <Button variant="secondary" onClick={() => setBulkLabelsOpen(true)} className="px-3 py-1.5 text-xs rounded-lg">
              <Tag size={13} /> Print labels
            </Button>
            <Button variant="secondary" onClick={() => setReceiptSales(selectedVisible)} className="px-3 py-1.5 text-xs rounded-lg">
              <Receipt size={13} /> Print receipts
            </Button>
            <Button variant="secondary" onClick={askBulkUpaya} disabled={sendingUpaya} className="px-3 py-1.5 text-xs rounded-lg">
              <Truck size={13} /> {sendingUpaya ? "Sending…" : "Send to Upaya"}
            </Button>
            <Button variant="secondary" onClick={() => setMoveFutureOpen(true)} className="px-3 py-1.5 text-xs rounded-lg">
              <CalendarClock size={13} /> Send to future
            </Button>
            <Button variant="secondary" onClick={() => setSelectedIds(new Set())} className="px-3 py-1.5 text-xs rounded-lg">Clear</Button>
            <Button variant="danger" onClick={askBulkDelete} className="px-3 py-1.5 text-xs rounded-lg">
              <Trash2 size={13} /> Delete Selected
            </Button>
          </div>
        </div>
      )}

      {/* Orders: cards on phones (the page scrolls); a table from tablet width up,
          where the rows scroll in their box and the column names stay on top */}
      <div className="bg-card border border-border/80 rounded-2xl shadow-sm overflow-hidden flex flex-col lg:min-h-[20rem] lg:flex-1">
        <div ref={tableScroll} className="scroll-mt-3 md:max-h-[calc(100dvh-8rem)] md:overflow-auto md:overscroll-contain lg:max-h-none lg:min-h-0 lg:flex-1">
          {showFuture ? (
            <FutureOrdersTable rows={future.rows} reload={future.reload} search={search} onMoved={() => refetch({ quiet: true })} />
          ) : (<>
          <div className="md:hidden">
            {!loading && displayed.length > 0 && (
              <label className="flex cursor-pointer items-center gap-3 border-b border-border/60 bg-muted/40 px-3.5 py-2.5 text-xs font-semibold text-muted-foreground">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAll}
                  className="h-5 w-5 rounded border-border accent-primary"
                />
                Select all on this page
              </label>
            )}
            {loading && (
              <div className="divide-y divide-border/40" aria-hidden>
                {Array.from({ length: 5 }, (_, i) => (
                  <div key={i} className="space-y-2 px-3.5 py-3.5">
                    <Pulse className="h-4 w-1/2" />
                    <Pulse className="h-3.5 w-3/4" />
                    <Pulse className="h-7 w-2/3" />
                  </div>
                ))}
              </div>
            )}
            <ul className="divide-y divide-border/40">
              {!loading && displayed.map(sale => {
                const key = customerKey(sale);
                const address = deliveryAddress(sale.customerAddress);
                const selected = selectedIds.has(sale.id);
                return (
                  <li key={sale.id} onClick={e => openCustomer(e, key)} className={cn("data-row flex cursor-pointer gap-3 px-3.5 py-3", orderRowEdge(sale, "item"), selected && "bg-primary/5")}>
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleSelected(sale.id)}
                      aria-label={`Select order ${sale.invoiceNumber}`}
                      className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border-border accent-primary"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-bold">{sale.invoiceNumber}</span>
                            {sale.source === "website" && (
                              <span className="flex items-center gap-1 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-blue-700 dark:bg-blue-950/30 dark:text-blue-400">
                                <Globe size={9} /> Website
                              </span>
                            )}
                            {isPR(sale) && (
                              <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-primary dark:bg-primary/20 dark:text-red-400" title="Given free for promotion">PR</span>
                            )}
                            <ExchangeBadge sale={sale} />
                          </p>
                          <p className="mt-1 truncate text-[13px] font-semibold text-foreground">{sale.customerName || "Walk-in Customer"}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          <CodAmount sale={sale} />
                          <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                            {formatNepalDate(sale.createdAt, undefined, { day: "numeric", month: "short" })}, {formatNepalTime(sale.createdAt, [], { hour: "numeric", minute: "2-digit" })}
                          </p>
                        </div>
                      </div>
                      {(sale.customer || sale.customerPhone) && (
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                          {sale.customer && <span className="font-mono">{sale.customer.code}</span>}
                          {sale.customerPhone && (
                            <a href={`tel:${sale.customerPhone}`} className="font-semibold text-foreground/80 underline-offset-2 hover:underline">{sale.customerPhone}</a>
                          )}
                          {sale.customerAltPhone && (
                            <a href={`tel:${sale.customerAltPhone}`} title="Alternative number" className="underline-offset-2 hover:underline">alt {sale.customerAltPhone}</a>
                          )}
                        </p>
                      )}
                      {(address || sale.courierAreaTitle) && (
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {[address, sale.courierAreaTitle && `Hub: ${sale.courierAreaTitle}`].filter(Boolean).join(" · ")}
                        </p>
                      )}
                      {byUpayaSend && sale.courierBookedAt && (
                        <p className="mt-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                          Sent with Upaya {formatNepalDate(sale.courierBookedAt, undefined, { day: "numeric", month: "short" })}, {formatNepalTime(sale.courierBookedAt, [], { hour: "numeric", minute: "2-digit" })}
                        </p>
                      )}
                      {(sale.courierStatus || instantCourierLabel(sale.deliveryVia) || referralLabel(sale.referral)) && (
                        <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {sale.courierStatus && (
                            <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold", courierStatusStyle(sale.courierStatus))}>
                              Upaya: {courierStatusLabel(sale.courierStatus)}
                            </span>
                          )}
                          {instantCourierLabel(sale.deliveryVia) && (
                            <span className="whitespace-nowrap text-[10px] font-bold text-sky-700 dark:text-sky-300">via {instantCourierLabel(sale.deliveryVia)}</span>
                          )}
                          {referralLabel(sale.referral) && (
                            <span className="whitespace-nowrap text-[10px] font-bold text-violet-700 dark:text-violet-300" title={sale.referral ?? ""}>from {referralLabel(sale.referral)}</span>
                          )}
                        </p>
                      )}
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <Dropdown
                            aria-label={`Delivery status of ${sale.invoiceNumber}`}
                            value={sale.deliveryStatus}
                            onChange={status => changeRowStatus(sale, status)}
                            options={DELIVERY_STATUSES}
                            disabled={statusSaving.has(sale.id)}
                            className="w-fit"
                            triggerClassName={cn(
                              "w-auto gap-1 px-2.5 py-1 rounded-full border-transparent text-[10px] font-extrabold uppercase whitespace-nowrap [&>svg]:text-current [&>svg]:opacity-70",
                              DELIVERY_STYLES[sale.deliveryStatus] ?? DELIVERY_STYLES.IN_PROCESS,
                              sentWithUpaya(sale) && SENT_STATUS_BORDER,
                              statusSaving.has(sale.id) && "animate-pulse"
                            )}
                          />
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {(sale.courierTrackingCode || (sale.deliveryStatus === "IN_PROCESS" && !sale.deliveryVia)) && (
                            <button
                              type="button"
                              onClick={() => openCourier(sale)}
                              aria-label={`${sale.courierTrackingCode ? "Track" : "Send to Upaya:"} order ${sale.invoiceNumber}`}
                              className={cn(phoneIconButton, sale.courierTrackingCode && "text-primary border-primary/40")}
                            >
                              <Truck size={15} />
                            </button>
                          )}
                          <button type="button" onClick={() => openLabel(sale)} aria-label={`Print label for order ${sale.invoiceNumber}`} className={phoneIconButton}>
                            <Tag size={15} />
                          </button>
                          <button type="button" onClick={() => setReceiptSales([sale])} aria-label={`Print receipt for order ${sale.invoiceNumber}`} className={phoneIconButton}>
                            <Receipt size={15} />
                          </button>
                          <button type="button" onClick={() => startEdit(sale)} aria-label={`Edit order ${sale.invoiceNumber}`} className={phoneIconButton}>
                            <Edit2 size={15} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
          <table className="hidden w-full text-sm md:table">
            <thead>
              <tr>
                <th className={cn(stickyTh, "px-5 py-3 w-10")}>
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    aria-label="Select all orders"
                    className="w-4 h-4 rounded border-border cursor-pointer accent-primary"
                  />
                </th>
                <th className={cn(th, "hidden sm:table-cell")}>SN</th>
                <th className={cn(th, "hidden md:table-cell")}>Date</th>
                <th className={th}>Order ID</th>
                <th className={th}>Customer</th>
                <th className={cn(th, "hidden lg:table-cell")}>Phone</th>
                <th className={cn(th, "text-right")}>COD Amount</th>
                <th className={cn(th, "text-right hidden lg:table-cell")}>Delivery Amount</th>
                <th className={cn(th, "hidden sm:table-cell")}>Status</th>
                <th className={cn(th, "text-right w-32 sm:w-40")}>Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {loading && <PlaceholderRows columns={ORDER_COLUMNS} />}
              {!loading && displayed.map((sale, i) => {
                const key = customerKey(sale);
                return (
                  <tr key={sale.id} onClick={(e) => openCustomer(e, key)} className={cn("data-row cursor-pointer", orderRowEdge(sale, "row"), selectedIds.has(sale.id) && "bg-primary/5")}>
                    {/* The whole cell ticks the box (a click on the box lands here too), so a Shift-click
                        just beside the small box still selects the range instead of doing nothing. */}
                    <td
                      className="px-5 py-3.5 cursor-pointer"
                      onClick={e => { e.stopPropagation(); toggleSelected(sale.id, e.shiftKey); }}
                      // Shift-click would otherwise select the text between the rows.
                      onMouseDown={e => { if (e.shiftKey) e.preventDefault(); }}
                      title="Shift-click to select a range"
                    >
                      <input
                        type="checkbox"
                        checked={selectedIds.has(sale.id)}
                        onChange={() => {}}
                        aria-label={`Select order ${sale.invoiceNumber}`}
                        className="w-4 h-4 rounded border-border cursor-pointer accent-primary"
                      />
                    </td>
                    <td className="px-5 py-3.5 text-xs text-muted-foreground font-medium hidden sm:table-cell">{pager.offset + i + 1}</td>
                    <td className="px-5 py-3.5 text-xs text-muted-foreground font-medium whitespace-nowrap hidden md:table-cell">
                      {formatNepalDate(sale.createdAt)}
                      <span className="block text-[11px] font-normal tabular-nums">{formatNepalTime(sale.createdAt, [], { hour: "numeric", minute: "2-digit" })}</span>
                      {byUpayaSend && sale.courierBookedAt && (
                        <span className="mt-1 block text-[10px] font-bold text-emerald-700 dark:text-emerald-400" title="When it was sent with Upaya">
                          Sent {formatNepalDate(sale.courierBookedAt, undefined, { day: "numeric", month: "short" })}, {formatNepalTime(sale.courierBookedAt, [], { hour: "numeric", minute: "2-digit" })}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-1.5">
                        <Link href={`/customers/${encodeURIComponent(key)}`} className="font-bold text-xs font-mono hover:text-primary transition-colors whitespace-nowrap">
                          {sale.invoiceNumber}
                        </Link>
                        {sale.source === "website" && (
                          <span className="flex items-center gap-1 text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-full whitespace-nowrap bg-blue-100 dark:bg-blue-950/30 text-blue-700 dark:text-blue-400">
                            <Globe size={9} /> Website
                          </span>
                        )}
                        {isPR(sale) && (
                          <span className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-full whitespace-nowrap bg-primary/10 dark:bg-primary/20 text-primary dark:text-red-400" title="Given free for promotion">PR</span>
                        )}
                        <ExchangeBadge sale={sale} className="whitespace-nowrap" />
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5 md:hidden">{formatNepalDate(sale.createdAt)} · {formatNepalTime(sale.createdAt, [], { hour: "numeric", minute: "2-digit" })}</p>
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-xs">
                      {sale.customerName || "Walk-in Customer"}
                      {sale.customer && <p className="text-[11px] text-muted-foreground mt-0.5 font-mono font-medium">{sale.customer.code}</p>}
                      <p className="text-[11px] text-muted-foreground mt-0.5 font-normal lg:hidden">{sale.customerPhone || "—"}{sale.customerAltPhone && ` · alt ${sale.customerAltPhone}`}</p>
                    </td>
                    <td className="px-5 py-3.5 text-xs hidden lg:table-cell">
                      <span className={cn(!sale.customerPhone && "text-muted-foreground italic")}>
                        {sale.customerPhone || "—"}
                      </span>
                      {sale.customerAltPhone && (
                        <p className="text-[11px] text-muted-foreground mt-0.5" title="Alternative number">alt {sale.customerAltPhone}</p>
                      )}
                      {sale.customerAddress && (
                        <p className="text-[11px] text-muted-foreground mt-0.5 truncate max-w-[140px]" title={sale.customerAddress}>{sale.customerAddress}</p>
                      )}
                      {sale.courierAreaTitle && (
                        <p className="text-[11px] text-muted-foreground mt-0.5 truncate max-w-[140px]" title={sale.courierAreaTitle}>Hub: {sale.courierAreaTitle}</p>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <CodAmount sale={sale} />
                    </td>
                    <td className="px-5 py-3.5 text-right hidden lg:table-cell whitespace-nowrap">
                      <span className="font-extrabold text-xs">{formatNPR(sale.deliveryAmount ?? 0)}</span>
                    </td>
                    <td className="px-5 py-3.5 hidden sm:table-cell">
                      {/* Click the status pill to change it right here */}
                      <Dropdown
                        aria-label={`Delivery status of ${sale.invoiceNumber}`}
                        value={sale.deliveryStatus}
                        onChange={status => changeRowStatus(sale, status)}
                        options={DELIVERY_STATUSES}
                        disabled={statusSaving.has(sale.id)}
                        className="w-fit"
                        triggerClassName={cn(
                          "w-auto gap-1 px-2 py-0.5 rounded-full border-transparent text-[10px] font-extrabold uppercase whitespace-nowrap hover:border-current/30 [&>svg]:text-current [&>svg]:opacity-70",
                          DELIVERY_STYLES[sale.deliveryStatus] ?? DELIVERY_STYLES.IN_PROCESS,
                          sentWithUpaya(sale) && SENT_STATUS_BORDER,
                          statusSaving.has(sale.id) && "animate-pulse"
                        )}
                      />
                      {referralLabel(sale.referral) && (
                        <p className="mt-1 text-[10px] font-bold text-violet-700 dark:text-violet-300 whitespace-nowrap" title={sale.referral ?? ""}>from {referralLabel(sale.referral)}</p>
                      )}
                      {instantCourierLabel(sale.deliveryVia) && (
                        <p className="mt-1 text-[10px] font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap">via {instantCourierLabel(sale.deliveryVia)}</p>
                      )}
                      {sale.courierStatus && (
                        <p className="mt-1">
                          <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap", courierStatusStyle(sale.courierStatus))}>
                            {courierStatusLabel(sale.courierStatus)}
                          </span>
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        {(sale.courierTrackingCode || (sale.deliveryStatus === "IN_PROCESS" && !sale.deliveryVia)) && (
                          <button
                            type="button"
                            onClick={() => openCourier(sale)}
                            aria-label={`${sale.courierTrackingCode ? "Track" : "Send to Upaya:"} order ${sale.invoiceNumber}`}
                            title={sale.courierTrackingCode ? "Track with Upaya" : "Send to Upaya"}
                            className={cn(iconButton, sale.courierTrackingCode && "text-primary border-primary/40")}
                          >
                            <Truck size={12} />
                          </button>
                        )}
                        <button type="button" onClick={() => openLabel(sale)} aria-label={`Print label for order ${sale.invoiceNumber}`} title="Print label" className={iconButton}>
                          <Tag size={12} />
                        </button>
                        <button type="button" onClick={() => setReceiptSales([sale])} aria-label={`Print receipt for order ${sale.invoiceNumber}`} title="Print receipt" className={iconButton}>
                          <Receipt size={12} />
                        </button>
                        <button type="button" onClick={() => startEdit(sale)} aria-label={`Edit order ${sale.invoiceNumber}`} className={iconButton}>
                          <Edit2 size={12} />
                        </button>
                        <Link href={`/customers/${encodeURIComponent(key)}`} aria-label={`View customer for order ${sale.invoiceNumber}`} className={cn(iconButton, "hidden sm:flex")}>
                          <ChevronRight size={14} />
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!loading && filtered.length === 0 && (
            sales.length === 0 ? (
              <EmptyState icon={Users} title="No customers yet" description="Orders appear here automatically once a sale is recorded in the POS." />
            ) : (
              <EmptyState icon={Search} title="No matching orders" description="Try adjusting your search or filters." />
            )
          )}
          </>)}
        </div>

        {!loading && !showFuture && (
          <Pagination
            page={pager.page}
            pageCount={pager.pageCount}
            pageSize={pager.pageSize}
            total={pager.total}
            offset={pager.offset}
            onPage={goToPage}
            onPageSize={changePageSize}
          />
        )}
      </div>

      {/* Room to scroll the last orders and the page buttons above the floating bulk bar (phones). */}
      {!showFuture && selectedVisible.length > 0 && <div aria-hidden className="h-24 shrink-0 md:hidden" />}

      <Modal
        open={showEdit}
        onClose={() => setShowEdit(false)}
        title="Edit order"
        description={editing?.invoiceNumber}
        size="lg"
        busy={saving}
        dirty={itemsChanged || JSON.stringify(editForm) !== JSON.stringify(initialEdit) || (editing !== null && (hubChanged(editing, editHub) || editService !== serviceOf(editing) || editType !== orderTypeOf(editing)))}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowEdit(false)} disabled={saving} className="flex-1">Cancel</Button>
            <Button onClick={saveEdit} loading={saving} className="flex-1">{saving ? "Saving…" : "Save Changes"}</Button>
          </>
        }
      >
        <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {editing && editing.kind !== "pr" && (
            <div className="space-y-1.5 sm:col-span-2">
              <span className="text-xs font-semibold text-muted-foreground">Order type</span>
              <div role="radiogroup" aria-label="Order type" className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-muted">
                {ORDER_TYPES.map(option => {
                  const locked = option.value !== "delivery" && Boolean(editing.courierTrackingCode);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={editType === option.value}
                      disabled={locked}
                      title={locked ? "Booked with Upaya, so it stays a delivery" : undefined}
                      onClick={() => {
                        setEditType(option.value);
                        // A walk-in or Yango order was handed over; as Self it's on its way with our staff.
                        const wasHandedOver = orderTypeOf(editing) === "walkin" || orderTypeOf(editing) === "yango";
                        if (option.value === "self" && wasHandedOver && editForm.deliveryStatus === "DELIVERED") {
                          setEditForm(f => ({ ...f, deliveryStatus: "IN_PROCESS" }));
                        } else if (option.value === orderTypeOf(editing)) {
                          setEditForm(f => ({ ...f, deliveryStatus: initialEdit.deliveryStatus }));
                        }
                      }}
                      className={cn("px-2 py-1.5 text-xs font-semibold rounded-lg transition-all disabled:opacity-40", editType === option.value ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground")}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              {editType !== orderTypeOf(editing) && (
                <p className="text-[12px] text-muted-foreground">
                  {editType === "delivery"
                    ? "Becomes a delivery: add the address, delivery charge and COD below."
                    : editType === "self"
                    ? "Becomes Self delivery: our staff take it and collect the whole total at the door, with no delivery charge."
                    : `Becomes ${editType === "yango" ? "a Yango order" : "a walk-in"}: paid and handed over, with no delivery charge or COD.`}
                </p>
              )}
            </div>
          )}
          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="edit-name" className="text-xs font-semibold text-muted-foreground">Customer name</label>
            <input id="edit-name" data-autofocus value={editForm.customerName} onChange={setField("customerName")} className={fieldClass} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="edit-phone" className="text-xs font-semibold text-muted-foreground">Phone</label>
            <input id="edit-phone" type="tel" value={editForm.customerPhone} onChange={setField("customerPhone")} className={fieldClass} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="edit-alt-phone" className="text-xs font-semibold text-muted-foreground">Alternative number <span className="font-normal">(optional)</span></label>
            <input id="edit-alt-phone" type="tel" value={editForm.customerAltPhone} onChange={setField("customerAltPhone")} className={fieldClass} />
          </div>
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-muted-foreground">Delivery status</span>
            <Dropdown aria-label="Delivery status" value={editForm.deliveryStatus} onChange={v => setEditForm(f => ({ ...f, deliveryStatus: v }))} options={DELIVERY_STATUSES} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="edit-address" className="text-xs font-semibold text-muted-foreground">Address</label>
            <input id="edit-address" value={editForm.customerAddress} onChange={setField("customerAddress")} className={fieldClass} />
          </div>
          {editing && (editing.source === "website" || editForm.customerAddress.trim() || editing.courierLocationId) && editType === "delivery" && (
            <div className="sm:col-span-2">
              <HubEditField
                sale={editing} value={editHub} onChange={setEditHub} service={editService} onServiceChange={setEditService} address={editForm.customerAddress} labelClass="text-xs font-semibold text-muted-foreground"
                onRate={charge => changeDelivery(String(charge))}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="edit-cod" className="text-xs font-semibold text-muted-foreground">COD amount (Rs.)</label>
            <input id="edit-cod" disabled={editType !== "delivery" && !(editType === "self" && editing !== null && orderTypeOf(editing) === "self")} type="number" inputMode="decimal" min={0} step="0.01" value={editForm.codAmount} onChange={setField("codAmount")} className={fieldClass} />
            {editing && editing.kind !== "pr" && (editing.paymentMethod !== "COD" || editing.paymentStatus === "PAID") && (
              <p className="text-[12px] text-muted-foreground">
                {editing.paymentMethod === "QR" ? "Paid by QR" : editing.paymentMethod === "CASH" ? "Paid at the till" : "Fully paid"}, so 0 to collect. Type an amount if the rider still has to collect something: the order becomes {editing.paymentMethod === "COD" ? "unpaid" : "part paid, cash on delivery"}.
              </p>
            )}
            {editing?.courierTrackingCode && <p className="text-[12px] text-muted-foreground">Upaya keeps the amount it was booked with. Changing it here doesn&apos;t update the rider.</p>}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="edit-delivery" className="text-xs font-semibold text-muted-foreground">Delivery amount (Rs.)</label>
            <input id="edit-delivery" disabled={editType !== "delivery"} type="number" inputMode="decimal" min={0} step="0.01" value={editForm.deliveryAmount} onChange={e => changeDelivery(e.target.value)} className={fieldClass} />
          </div>
          {editing && (
            <div className="space-y-2 sm:col-span-2">
              <div className="flex items-baseline justify-between gap-2 border-t border-border/60 pt-4">
                <span className="text-xs font-semibold text-muted-foreground">Items</span>
                {itemsChanged && (
                  <span className="text-[11px] text-muted-foreground">Saving takes added units out of stock and asks about removed ones.</span>
                )}
              </div>
              {editing.deliveryStatus === "CANCELLED" || editing.deliveryStatus === "RETURNED" ? (
                <p className="rounded-xl bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground">
                  This order is {editing.deliveryStatus === "CANCELLED" ? "cancelled" : "returned"}, so its items can&apos;t be changed.
                </p>
              ) : (
                <OrderItemsEditor
                  sale={editing}
                  lines={editLines}
                  onLinesChange={lines => changeItems(lines, editDiscount)}
                  discount={editDiscount}
                  onDiscountChange={d => changeItems(editLines, d)}
                />
              )}
              {itemsChanged && editing.courierTrackingCode && (
                <p className="text-[12px] text-amber-700 dark:text-amber-400">This order is already booked with Upaya, which keeps the amount it was booked with.</p>
              )}
            </div>
          )}
        </div>
      </Modal>
      {editing && (
        <ItemChangeConfirm
          open={confirmingItems}
          invoiceNumber={editing.invoiceNumber}
          changes={itemChanges}
          onClose={() => setConfirmingItems(false)}
          onConfirm={commitEdit}
        />
      )}

      {courierSale && (
        <CourierDialog key={courierSale.id} open={showCourier} onClose={() => setShowCourier(false)} sale={courierSale} onChanged={() => refetch({ quiet: true })} />
      )}

      <UpayaBatchDialog batch={upayaBatch} onClose={() => setUpayaBatch(null)} onSend={sendBatchToUpaya} />

      {receiptSales.length > 0 && (
        <ReceiptDialog open onClose={() => setReceiptSales([])} sales={receiptSales} store={store} />
      )}
      <RecentlyDeletedDialog open={trashOpen} onClose={() => setTrashOpen(false)} onRestored={() => refetch({ quiet: true })} />
      {moveFutureOpen && selectedVisible.length > 0 && (
        <MoveToFutureDialog
          open={moveFutureOpen}
          onClose={() => setMoveFutureOpen(false)}
          orders={selectedVisible}
          onMoved={async () => {
            setSelectedIds(new Set());
            await Promise.all([refetch(), future.reload()]);
          }}
        />
      )}
      {packingOpen && selectedVisible.length > 0 && (
        <PackingListDialog open={packingOpen} onClose={() => setPackingOpen(false)} orders={selectedVisible} />
      )}
      {bulkLabelsOpen && selectedVisible.length > 0 && (
        <CustomerLabelDialog open={bulkLabelsOpen} onClose={() => setBulkLabelsOpen(false)} orders={selectedVisible} store={store} />
      )}
      {labelSale && (
        <CustomerLabelDialog open={showLabel} onClose={() => setShowLabel(false)} order={labelSale} store={store} />
      )}

      <DeleteOrdersDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        orders={toDelete}
        allSales={sales}
        onDeleted={afterBulkDelete}
      />
      </div>
</>
  );
}
