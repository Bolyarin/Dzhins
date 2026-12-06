import type { CalendarEntry } from "../../api/calendar";
import { daysInMonth } from "../../lib/dates";

/** A day of the new-style calendar; the month is 1–12. */
export interface Day {
  year: number;
  month: number;
  day: number;
}

/** What the calendar shows (spec 6.15). */
export interface CalendarFilters {
  births: boolean;
  marriages: boolean;
  deaths: boolean;
  /** Only the births of living people and the marriages of living couples. */
  livingOnly: boolean;
}

export const DEFAULT_FILTERS: CalendarFilters = {
  births: true,
  marriages: true,
  deaths: true,
  livingOnly: false,
};

/** An entry on a day of a given year. */
export interface Occurrence {
  entry: CalendarEntry;
  /** Years since the event (at least 1). */
  years: number;
  /** A multiple of 10 or of 25. */
  round: boolean;
}

/** Today on this computer. */
export function today(): Day {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

const toTime = (day: Day) => Date.UTC(day.year, day.month - 1, day.day);

function fromTime(time: number): Day {
  const date = new Date(time);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function addDays(day: Day, days: number): Day {
  return fromTime(toTime(day) + days * 86_400_000);
}

export const sameDay = (a: Day, b: Day) =>
  a.year === b.year && a.month === b.month && a.day === b.day;

/** The month before or after (`by` = -1 or 1). */
export function addMonths(shown: { year: number; month: number }, by: number) {
  const index = shown.year * 12 + shown.month - 1 + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The day of the month an entry falls on in `year`: 29 February is 28 February in
 * the other years. */
export function dayIn(entry: CalendarEntry, year: number): number {
  return entry.month === 2 && entry.day === 29 && daysInMonth("gregorian", year, 2) === 28
    ? 28
    : entry.day;
}

export function isRound(years: number): boolean {
  return years % 10 === 0 || years % 25 === 0;
}

function shows(entry: CalendarEntry, filters: CalendarFilters): boolean {
  switch (entry.kind) {
    case "birth":
      return filters.births && (!filters.livingOnly || entry.living);
    case "death":
      return filters.deaths && !filters.livingOnly;
    default:
      return filters.marriages && (!filters.livingOnly || entry.living);
  }
}

/** The entries on a day, without those from that year or later. */
export function occurrencesOn(
  entries: readonly CalendarEntry[],
  day: Day,
  filters: CalendarFilters,
): Occurrence[] {
  const out: Occurrence[] = [];
  for (const entry of entries) {
    const years = day.year - entry.year;
    if (
      entry.month === day.month &&
      dayIn(entry, day.year) === day.day &&
      years >= 1 &&
      shows(entry, filters)
    ) {
      out.push({ entry, years, round: isRound(years) });
    }
  }
  return out;
}

/** The days from `from` on, for `days` days, that have entries. */
export function upcoming(
  entries: readonly CalendarEntry[],
  from: Day,
  days: number,
  filters: CalendarFilters,
): { day: Day; occurrences: Occurrence[] }[] {
  const out: { day: Day; occurrences: Occurrence[] }[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(from, i);
    const occurrences = occurrencesOn(entries, day, filters);
    if (occurrences.length > 0) out.push({ day, occurrences });
  }
  return out;
}

/** The weeks of a month, Monday first; days outside the month are null. */
export function monthWeeks(year: number, month: number): (number | null)[][] {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (first + 6) % 7;
  const cells: (number | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth("gregorian", year, month) }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The months whose entries the view needs, in order, each once. */
export function monthsOf(...days: { month: number }[]): number[] {
  return [...new Set(days.map((day) => day.month))].sort((a, b) => a - b);
}
