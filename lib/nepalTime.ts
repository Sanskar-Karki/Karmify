// Every day, week, month and clock time in Karmify is Nepal time, whatever the
// device's own clock or time zone is set to (a tablet bought abroad, a phone
// on another zone, or the server, which runs in UTC). Nepal is UTC+05:45 all
// year, with no daylight saving, so a fixed offset is exact.
//
// Two kinds of value appear below:
// - an instant: a real moment (an order's createdAt, "now"), a plain Date;
// - a day key: a Nepal calendar day as "YYYY-MM-DD".
// Never use getHours(), getDate(), setHours() or new Date(y, m, d) on an
// instant: those read the device's zone. Use these helpers instead.

export const NEPAL_TZ = "Asia/Kathmandu";
export const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000;
export const DAY_MS = 86_400_000;

type DateInput = Date | string | number;

/** The Nepal clock reading of an instant. `month` is 0-11, `weekday` 0 (Sunday) to 6. */
export function nepalParts(value: DateInput = new Date()) {
  const s = new Date(new Date(value).getTime() + NEPAL_OFFSET_MS);
  return {
    year: s.getUTCFullYear(),
    month: s.getUTCMonth(),
    day: s.getUTCDate(),
    hour: s.getUTCHours(),
    minute: s.getUTCMinutes(),
    weekday: s.getUTCDay(),
  };
}

/**
 * The instant a Nepal clock shows this date and time. Like new Date(y, m, d),
 * out-of-range values roll over: month -1 is last December, day 0 the last
 * day of the month before.
 */
export const nepalDate = (year: number, month: number, day = 1, hour = 0, minute = 0) =>
  new Date(Date.UTC(year, month, day, hour, minute) - NEPAL_OFFSET_MS);

/** Midnight in Nepal on the day of `value`, moved `addDays` days. */
export function nepalStartOfDay(value: DateInput = new Date(), addDays = 0) {
  const p = nepalParts(value);
  return nepalDate(p.year, p.month, p.day + addDays);
}

/** The start of the hour in Nepal (Nepal's quarter-hour offset makes this differ from UTC's). */
export function nepalStartOfHour(value: DateInput) {
  const p = nepalParts(value);
  return nepalDate(p.year, p.month, p.day, p.hour);
}

/** Midnight in Nepal on the 1st of the month of `value`, moved `addMonths` months. */
export function nepalStartOfMonth(value: DateInput = new Date(), addMonths = 0) {
  const p = nepalParts(value);
  return nepalDate(p.year, p.month + addMonths, 1);
}

/** Moves an instant by whole days (exact: Nepal has no daylight saving). */
export const addDaysTo = (value: DateInput, days: number) => new Date(new Date(value).getTime() + days * DAY_MS);

const pad = (n: number) => String(n).padStart(2, "0");

/** The Nepal day of an instant as "YYYY-MM-DD". */
export function nepalDayKey(value: DateInput = new Date()) {
  const p = nepalParts(value);
  return `${p.year}-${pad(p.month + 1)}-${pad(p.day)}`;
}

/** Today in Nepal as "YYYY-MM-DD". */
export const nepalTodayKey = () => nepalDayKey(new Date());

/** The instant a Nepal day ("YYYY-MM-DD") starts. */
export function nepalDayStart(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return nepalDate(y, m - 1, d);
}

/**
 * The Nepal midnight of a calendar day picked on a date grid, where the
 * picker built the day as new Date(y, m, d). Only the y/m/d are used.
 */
export const nepalStartOfPickedDay = (picked: Date) => nepalDate(picked.getFullYear(), picked.getMonth(), picked.getDate());

/** Whole Nepal days between two instants' days: 0 the same day, 1 if `value` was yesterday. */
export const nepalDaysAgo = (value: DateInput, now: DateInput = new Date()) =>
  Math.round((nepalStartOfDay(now).getTime() - nepalStartOfDay(value).getTime()) / DAY_MS);

// Formatting: always show an instant as the Nepal clock shows it. Same
// arguments as toLocaleString(locale, options). The instant is moved by Nepal's
// offset and shown as UTC, rather than asking for "Asia/Kathmandu": some
// devices (tablets sold abroad, older Android) have missing or wrong zone data,
// but every device knows UTC.
const shifted = (value: DateInput) => new Date(new Date(value).getTime() + NEPAL_OFFSET_MS);
const inUtc = (options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormatOptions => ({ ...options, timeZone: "UTC" });

/** Date and time in Nepal, like toLocaleString(). */
export const formatNepal = (value: DateInput, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) =>
  shifted(value).toLocaleString(locale, inUtc(options));

/** The date in Nepal, like toLocaleDateString(). */
export const formatNepalDate = (value: DateInput, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) =>
  shifted(value).toLocaleDateString(locale, inUtc(options));

/** The time in Nepal, like toLocaleTimeString(). */
export const formatNepalTime = (value: DateInput, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) =>
  shifted(value).toLocaleTimeString(locale, inUtc(options));
