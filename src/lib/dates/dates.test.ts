import { describe, expect, it } from "vitest";
import { dateOfDay, dayNumber, daysInMonth, julianToGregorian } from "./calendar";
import { formatDate, type DateStyle } from "./format";
import type { DatePart, DateValue } from "./model";
import { parseDate } from "./parse";

const on = (year: number, month?: number, day?: number): DatePart => {
  const part: DatePart = { year };
  if (month !== undefined) part.month = month;
  if (day !== undefined) part.day = day;
  return part;
};

function parsed(text: string): DateValue | undefined {
  const result = parseDate(text);
  return result.status === "date" ? result.value : undefined;
}

describe("calendar", () => {
  it("converts old style to new style", () => {
    // The spec's example.
    expect(julianToGregorian({ year: 1890, month: 2, day: 21 })).toEqual(on(1890, 3, 5));
    // 12 days until 28 Feb 1900 old style, 13 from 29 Feb 1900 old style on.
    expect(julianToGregorian({ year: 1900, month: 2, day: 28 })).toEqual(on(1900, 3, 12));
    expect(julianToGregorian({ year: 1900, month: 2, day: 29 })).toEqual(on(1900, 3, 13));
    // Bulgaria switched: 31 March 1916 old style was followed by 14 April 1916 new style.
    expect(julianToGregorian({ year: 1916, month: 3, day: 31 })).toEqual(on(1916, 4, 13));
    expect(julianToGregorian({ year: 1877, month: 12, day: 25 })).toEqual(on(1878, 1, 6));
  });

  it("matches the Rust day numbers and round-trips them", () => {
    expect(dayNumber("gregorian", 2000, 1, 1)).toBe(2451545);
    expect(dayNumber("julian", 1582, 10, 4) + 1).toBe(dayNumber("gregorian", 1582, 10, 15));
    for (const calendar of ["gregorian", "julian"] as const) {
      for (const year of [1, 100, 1582, 1700, 1899, 1900, 1916, 2000, 2024, 9999]) {
        for (let month = 1; month <= 12; month++) {
          for (const day of [1, daysInMonth(calendar, year, month)]) {
            expect(dateOfDay(calendar, dayNumber(calendar, year, month, day))).toEqual(
              on(year, month, day),
            );
          }
        }
      }
    }
  });

  it("knows the leap years of both calendars", () => {
    expect(daysInMonth("julian", 1900, 2)).toBe(29);
    expect(daysInMonth("gregorian", 1900, 2)).toBe(28);
    expect(daysInMonth("gregorian", 2000, 2)).toBe(29);
    expect(daysInMonth("gregorian", 1890, 4)).toBe(30);
  });
});

describe("parseDate", () => {
  it("reads exact and partial dates in many spellings", () => {
    const march5 = { kind: "plain", start: on(1890, 3, 5) };
    for (const text of [
      "5.3.1890",
      "05.03.1890",
      "5/3/1890",
      "5-3-1890",
      "5 март 1890",
      "5 март 1890 г.",
      "5 мар. 1890г",
      "5.III.1890",
      "5 III 1890",
      "1890-03-05",
      "5 March 1890",
      "5 Mar 1890",
      "March 5, 1890",
      "march 5th 1890",
      "5 MAR 1890",
      "  5.3.1890  ",
    ]) {
      expect(parsed(text), text).toEqual(march5);
    }
    for (const text of ["03.1890", "3.1890", "март 1890", "III.1890", "March 1890", "1890-03"]) {
      expect(parsed(text), text).toEqual({ kind: "plain", start: on(1890, 3) });
    }
    for (const text of ["1890", "1890 г.", "1890г.", "1890 година"]) {
      expect(parsed(text), text).toEqual({ kind: "plain", start: on(1890) });
    }
    expect(parsed("21 февр. 1890")).toEqual({ kind: "plain", start: on(1890, 2, 21) });
    expect(parsed("1 септ. 1944")).toEqual({ kind: "plain", start: on(1944, 9, 1) });
    expect(parsed("890")).toEqual({ kind: "plain", start: on(890) });
  });

  it("reads about, calculated, estimated, before and after in both languages", () => {
    const cases: [string, DateValue["kind"]][] = [
      ["около 1890", "about"],
      ["ок. 1890", "about"],
      ["abt 1890", "about"],
      ["ABT. 1890", "about"],
      ["circa 1890", "about"],
      ["ca. 1890", "about"],
      ["c. 1890", "about"],
      ["~1890", "about"],
      ["изчислено 1890", "calculated"],
      ["изч. 1890", "calculated"],
      ["cal 1890", "calculated"],
      ["calculated 1890", "calculated"],
      ["приблизително 1890", "estimated"],
      ["прибл. 1890", "estimated"],
      ["est 1890", "estimated"],
      ["преди 1890", "before"],
      ["bef. 1890", "before"],
      ["before 1890", "before"],
      ["след 1890", "after"],
      ["aft 1890", "after"],
      ["after 1890", "after"],
    ];
    for (const [text, kind] of cases) {
      expect(parsed(text), text).toEqual({ kind, start: on(1890) });
    }
    expect(parsed("около 5.3.1890")).toEqual({ kind: "about", start: on(1890, 3, 5) });
    // "ок" is not the start of "октомври".
    expect(parsed("октомври 1890")).toEqual({ kind: "plain", start: on(1890, 10) });
  });

  it("reads ranges and periods", () => {
    const between = { kind: "between", start: on(1880), end: on(1885) };
    expect(parsed("между 1880 и 1885")).toEqual(between);
    expect(parsed("between 1880 and 1885")).toEqual(between);
    expect(parsed("BET 1880 AND 1885")).toEqual(between);

    const period = { kind: "period", start: on(1880), end: on(1885) };
    for (const text of [
      "от 1880 до 1885",
      "from 1880 to 1885",
      "1880–1885",
      "1880 - 1885",
      "1880-1885",
    ]) {
      expect(parsed(text), text).toEqual(period);
    }
    expect(parsed("от 1912")).toEqual({ kind: "period", start: on(1912) });
    expect(parsed("from 1912")).toEqual({ kind: "period", start: on(1912) });
    expect(parsed("до 1945")).toEqual({ kind: "period", end: on(1945) });
    expect(parsed("until 1945")).toEqual({ kind: "period", end: on(1945) });
    expect(parsed("от 5.3.1890 до април 1891")).toEqual({
      kind: "period",
      start: on(1890, 3, 5),
      end: on(1891, 4),
    });
  });

  it("reads old style and new style marks", () => {
    const old = { kind: "plain", calendar: "julian", start: on(1890, 2, 21) };
    for (const text of [
      "21.2.1890 ст. ст.",
      "21.2.1890 ст.ст.",
      "21.2.1890 по стар стил",
      "21 февр. 1890 ст. ст.",
      "21 Feb 1890 O.S.",
      "21 Feb 1890 OS",
      "21 Feb 1890 old style",
      "21 Feb 1890 julian",
      "21 февр. 1890 ст. ст. (5 март 1890 н. ст.)",
    ]) {
      expect(parsed(text), text).toEqual(old);
    }
    expect(parsed("5.3.1890 н. ст.")).toEqual({ kind: "plain", start: on(1890, 3, 5) });
    expect(parsed("около 1890 ст. ст.")).toEqual({
      kind: "about",
      calendar: "julian",
      start: on(1890),
    });
    // 29 February 1900 exists only in the old style.
    expect(parsed("29.2.1900 ст. ст.")).toEqual({
      kind: "plain",
      calendar: "julian",
      start: on(1900, 2, 29),
    });
  });

  it("keeps anything else as free text and says why", () => {
    const text = (input: string) => parseDate(input);
    expect(text("")).toEqual({ status: "empty" });
    expect(text("   ")).toEqual({ status: "empty" });
    expect(text("по време на  войната")).toEqual({
      status: "text",
      value: { kind: "text", text: "по време на войната" },
      reason: "notRecognized",
    });
    for (const input of ["31.02.1890", "29.2.1900", "5.13.1890", "32 март 1890", "000"]) {
      const result = text(input);
      expect(result.status, input).toBe("text");
      expect(result.status === "text" && result.reason, input).toBe("noSuchDate");
    }
    expect(text("между 1885 и 1880")).toMatchObject({ status: "text", reason: "endBeforeStart" });
    for (const input of ["5 мрт 1890", "90", "5.3", "1890 ст. ст. н. ст.", "около", "между 1880"]) {
      expect(text(input), input).toMatchObject({ status: "text", reason: "notRecognized" });
    }
    // Free text keeps its case; only the spaces are tidied.
    expect(text(" Великден 1890 ")).toMatchObject({
      value: { kind: "text", text: "Великден 1890" },
    });
  });
});

describe("formatDate", () => {
  const bgLong = { language: "bg", style: "long" } as const;
  const enLong = { language: "en", style: "long" } as const;

  it("writes every kind of date in both languages and styles", () => {
    const value = (kind: DateValue["kind"], start?: DatePart, end?: DatePart): DateValue => ({
      kind,
      start,
      end,
    });
    expect(formatDate(value("plain", on(1890, 3, 5)), bgLong)).toBe("5 март 1890");
    expect(formatDate(value("plain", on(1890, 3, 5)), enLong)).toBe("5 Mar 1890");
    expect(formatDate(value("plain", on(1890, 3, 5)), { language: "bg", style: "numeric" })).toBe(
      "05.03.1890",
    );
    expect(formatDate(value("plain", on(1890, 2)), bgLong)).toBe("февр. 1890");
    expect(formatDate(value("plain", on(1890, 2)), { language: "en", style: "numeric" })).toBe(
      "02.1890",
    );
    expect(formatDate(value("plain", on(1890)), bgLong)).toBe("1890");
    expect(formatDate(value("about", on(1890)), bgLong)).toBe("около 1890");
    expect(formatDate(value("calculated", on(1890)), enLong)).toBe("calculated 1890");
    expect(formatDate(value("estimated", on(1890)), bgLong)).toBe("приблизително 1890");
    expect(formatDate(value("before", on(1900)), bgLong)).toBe("преди 1900");
    expect(formatDate(value("after", on(1900)), enLong)).toBe("after 1900");
    expect(formatDate(value("between", on(1880), on(1885)), bgLong)).toBe("между 1880 и 1885");
    expect(formatDate(value("between", on(1880), on(1885)), enLong)).toBe("between 1880 and 1885");
    expect(formatDate(value("period", on(1880), on(1885)), bgLong)).toBe("от 1880 до 1885");
    expect(formatDate(value("period", on(1912)), enLong)).toBe("from 1912");
    expect(formatDate(value("period", undefined, on(1945)), bgLong)).toBe("до 1945");
    expect(formatDate({ kind: "text", text: "по време на войната" }, enLong)).toBe(
      "по време на войната",
    );
  });

  it("marks old-style dates and shows the new-style date when the day is known", () => {
    const old: DateValue = { kind: "plain", calendar: "julian", start: on(1890, 2, 21) };
    expect(formatDate(old, bgLong)).toBe("21 февр. 1890 ст. ст.");
    expect(formatDate(old, { ...bgLong, convert: true })).toBe(
      "21 февр. 1890 ст. ст. (5 март 1890 н. ст.)",
    );
    expect(formatDate(old, { language: "en", style: "numeric", convert: true })).toBe(
      "21.02.1890 O.S. (05.03.1890 N.S.)",
    );
    const range: DateValue = {
      kind: "between",
      calendar: "julian",
      start: on(1890, 2, 21),
      end: on(1890, 12, 25),
    };
    expect(formatDate(range, { ...enLong, convert: true })).toBe(
      "between 21 Feb 1890 and 25 Dec 1890 O.S. (between 5 Mar 1890 and 6 Jan 1891 N.S.)",
    );
    // Without a day there is no single new-style date.
    const year: DateValue = { kind: "about", calendar: "julian", start: on(1890) };
    expect(formatDate(year, { ...bgLong, convert: true })).toBe("около 1890 ст. ст.");
  });

  it("writes what parseDate reads back, in every language and style", () => {
    const values: DateValue[] = [
      { kind: "plain", start: on(1890, 3, 5) },
      { kind: "plain", start: on(1890, 11) },
      { kind: "plain", start: on(1890) },
      { kind: "about", start: on(1890, 1, 31) },
      { kind: "calculated", start: on(1890) },
      { kind: "estimated", start: on(1890, 9) },
      { kind: "before", start: on(1900) },
      { kind: "after", start: on(1900, 6, 1) },
      { kind: "between", start: on(1880), end: on(1885, 5) },
      { kind: "period", start: on(1880, 1, 1), end: on(1885, 12, 31) },
      { kind: "period", start: on(1912) },
      { kind: "period", end: on(1945, 5, 9) },
      { kind: "plain", calendar: "julian", start: on(1890, 2, 21) },
      { kind: "plain", calendar: "julian", start: on(1900, 2, 29) },
      { kind: "about", calendar: "julian", start: on(1890) },
      { kind: "between", calendar: "julian", start: on(1880, 8), end: on(1881, 3, 2) },
      { kind: "period", calendar: "julian", start: on(1876, 4, 20) },
      { kind: "text", text: "по време на войната" },
    ];
    for (const language of ["bg", "en"] as const) {
      for (const style of ["long", "numeric"] as DateStyle[]) {
        for (const convert of [false, true]) {
          for (const value of values) {
            const text = formatDate(value, { language, style, convert });
            expect(parsed(text) ?? parseDate(text).status, text).toEqual(
              value.kind === "text" ? "text" : value,
            );
          }
        }
      }
    }
  });
});
