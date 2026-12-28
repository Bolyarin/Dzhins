import { describe, expect, it } from "vitest";
import type { CalendarEntry } from "../../api/calendar";
import type { PersonBrief } from "../../api/families";
import {
  DEFAULT_FILTERS,
  addDays,
  addMonths,
  dayIn,
  isRound,
  monthWeeks,
  monthsOf,
  occurrencesOn,
  upcoming,
} from "./calendar";

let nextId = 1;
function entry(
  kind: CalendarEntry["kind"],
  [year, month, day]: [number, number, number],
  living = false,
): CalendarEntry {
  const person = { id: nextId, name: { given: `P${nextId}` } } as unknown as PersonBrief;
  return {
    id: nextId++,
    kind,
    bothRites: false,
    date: { kind: "plain", start: { year, month, day } },
    year,
    month,
    day,
    people: [person],
    family: null,
    living,
  };
}

describe("the calendar", () => {
  it("lays out a month in weeks from Monday", () => {
    // 1 December 2026 is a Tuesday; 31 December a Thursday.
    const weeks = monthWeeks(2026, 12);
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([null, 1, 2, 3, 4, 5, 6]);
    expect(weeks[4]).toEqual([28, 29, 30, 31, null, null, null]);
    // February 2027 starts on a Monday and has exactly four weeks.
    expect(monthWeeks(2027, 2)).toHaveLength(4);
  });

  it("moves by months and days across the year", () => {
    expect(addMonths({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(addMonths({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toEqual({
      year: 2027,
      month: 1,
      day: 1,
    });
    expect(monthsOf({ month: 12 }, { month: 1 }, { month: 12 })).toEqual([1, 12]);
  });

  it("shows 29 February on 28 February in other years", () => {
    const leap = entry("birth", [2000, 2, 29]);
    expect(dayIn(leap, 2024)).toBe(29);
    expect(dayIn(leap, 2026)).toBe(28);
    expect(occurrencesOn([leap], { year: 2026, month: 2, day: 28 }, DEFAULT_FILTERS)).toHaveLength(
      1,
    );
  });

  it("counts the years, marks round ones and leaves out the year of the event", () => {
    const birth = entry("birth", [1976, 12, 6], true);
    const day = { year: 2026, month: 12, day: 6 };
    expect(occurrencesOn([birth], day, DEFAULT_FILTERS)).toEqual([
      { entry: birth, years: 50, round: true },
    ]);
    expect(occurrencesOn([birth], { ...day, year: 1976 }, DEFAULT_FILTERS)).toEqual([]);
    expect([10, 25, 50, 75, 100].every(isRound)).toBe(true);
    expect([1, 15, 36, 45].some(isRound)).toBe(false);
  });

  it("filters by kind, and living only keeps the living births and couples", () => {
    const day = { year: 2026, month: 5, day: 1 };
    const living = entry("birth", [1990, 5, 1], true);
    const dead = entry("birth", [1890, 5, 1]);
    const death = entry("death", [1960, 5, 1]);
    const wedding = entry("church_marriage", [2000, 5, 1], true);
    const oldWedding = entry("civil_marriage", [1920, 5, 1]);
    const all = [living, dead, death, wedding, oldWedding];
    const ids = (filters = DEFAULT_FILTERS) =>
      occurrencesOn(all, day, filters).map((o) => o.entry.id);
    expect(ids()).toEqual(all.map((e) => e.id));
    expect(ids({ ...DEFAULT_FILTERS, livingOnly: true })).toEqual([living.id, wedding.id]);
    expect(ids({ ...DEFAULT_FILTERS, births: false, deaths: false })).toEqual([
      wedding.id,
      oldWedding.id,
    ]);
  });

  it("lists the upcoming days that have entries, into the next year", () => {
    const newYear = entry("birth", [1950, 1, 2]);
    const christmas = entry("death", [1980, 12, 25]);
    const later = entry("birth", [1950, 2, 20]);
    const days = upcoming(
      [newYear, christmas, later],
      { year: 2026, month: 12, day: 20 },
      30,
      DEFAULT_FILTERS,
    );
    expect(days.map((d) => [d.day, d.occurrences[0]?.years])).toEqual([
      [{ year: 2026, month: 12, day: 25 }, 46],
      [{ year: 2027, month: 1, day: 2 }, 77],
    ]);
  });
});
