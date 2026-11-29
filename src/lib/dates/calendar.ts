import type { Calendar, DatePart } from "./model";

/** The same rules as `src-tauri/src/tree/dates.rs`. */

export function isLeapYear(calendar: Calendar, year: number): boolean {
  if (calendar === "julian") return year % 4 === 0;
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function daysInMonth(calendar: Calendar, year: number, month: number): number {
  if (month === 2) return isLeapYear(calendar, year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** The Julian day number of a date in the given calendar (Fliegel and Van Flandern). */
export function dayNumber(calendar: Calendar, year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  const common = day + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4);
  return calendar === "gregorian"
    ? common - Math.floor(y / 100) + Math.floor(y / 400) - 32045
    : common - 32083;
}

/** The date of a Julian day number in the given calendar (Richards' algorithm). */
export function dateOfDay(calendar: Calendar, day: number): Required<DatePart> {
  let f = day + 1401;
  if (calendar === "gregorian") {
    f += Math.floor((Math.floor((4 * day + 274277) / 146097) * 3) / 4) - 38;
  }
  const e = 4 * f + 3;
  const g = Math.floor((e % 1461) / 4);
  const h = 5 * g + 2;
  const d = Math.floor((h % 153) / 5) + 1;
  const m = ((Math.floor(h / 153) + 2) % 12) + 1;
  const y = Math.floor(e / 1461) - 4716 + Math.floor((14 - m) / 12);
  return { year: y, month: m, day: d };
}

/** The new-style date of an old-style day (21 Feb 1890 → 5 Mar 1890). */
export function julianToGregorian(part: Required<DatePart>): Required<DatePart> {
  return dateOfDay("gregorian", dayNumber("julian", part.year, part.month, part.day));
}

/** The first day a (partial) date can mean: 1 January for a bare year. */
export function firstDay(calendar: Calendar, part: DatePart): number {
  return dayNumber(calendar, part.year, part.month ?? 1, part.day ?? 1);
}

/** The last day a (partial) date can mean: 31 December for a bare year. */
export function lastDay(calendar: Calendar, part: DatePart): number {
  const month = part.month ?? 12;
  return dayNumber(calendar, part.year, month, part.day ?? daysInMonth(calendar, part.year, month));
}
