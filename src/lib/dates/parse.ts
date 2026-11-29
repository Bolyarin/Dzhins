import { daysInMonth, firstDay, lastDay } from "./calendar";
import type { Calendar, DateKind, DatePart, DateValue } from "./model";
import { CALENDAR_MARKS, MONTHS_BY_WORD, QUALIFIERS } from "./words";

/** Why a text was kept as free text instead of a date. */
export type NotADateReason = "notRecognized" | "noSuchDate" | "endBeforeStart";

export type ParseResult =
  | { status: "empty" }
  | { status: "date"; value: DateValue }
  | { status: "text"; value: DateValue; reason: NotADateReason };

/** A date part, or "invalid" for the right shape with impossible numbers (31.02.1890). */
type PartResult = DatePart | "invalid" | null;

/**
 * Reads a date typed in Bulgarian or English (spec 5.4): "5.3.1890", "5 март 1890",
 * "около 1890", "between 1880 and 1885", "от 1912", "1880–1885", "21.2.1890 ст. ст." …
 * Numbers are always day, month, year. Anything else becomes a free-text date.
 */
export function parseDate(input: string): ParseResult {
  const original = input.trim().replace(/\s+/g, " ");
  if (original === "") return { status: "empty" };
  const asText = (reason: NotADateReason): ParseResult => ({
    status: "text",
    value: { kind: "text", text: original },
    reason,
  });

  let text = original.normalize("NFC").toLowerCase();
  // The new-style conversion the app shows itself, "(5 март 1890 н. ст.)", is dropped.
  text = text.replace(/\s*\(([^()]*)\)$/, (whole, inner: string) =>
    CALENDAR_MARKS.gregorian.some((mark) => mark.test(inner)) ? "" : whole,
  );

  const marks: Calendar[] = [];
  for (const calendar of ["julian", "gregorian"] as const) {
    for (const mark of CALENDAR_MARKS[calendar]) {
      if (mark.test(text)) {
        text = text.replace(mark, " ");
        marks.push(calendar);
      }
    }
  }
  if (new Set(marks).size > 1) return asText("notRecognized");
  const calendar: Calendar = marks[0] ?? "gregorian";
  text = text.replace(/\s+/g, " ").replace(/^[\s,;]+|[\s,;]+$/g, "");

  const result = parseStructure(text, calendar);
  if (typeof result === "string") return asText(result);
  return { status: "date", value: result };
}

function parseStructure(text: string, calendar: Calendar): DateValue | NotADateReason {
  let match = /^(?:между|between|bet\.?|btw\.?)\s+(.+?)\s+(?:и|and|&)\s+(.+)$/.exec(text);
  if (match) return range("between", calendar, match[1], match[2]);

  match = /^(?:от|from)\s+(.+?)\s+(?:до|to|until|till)\s+(.+)$/.exec(text);
  if (match) return range("period", calendar, match[1], match[2]);
  match = /^(?:от|from)\s+(.+)$/.exec(text);
  if (match) return range("period", calendar, match[1], undefined);
  match = /^(?:до|to|until|till)\s+(.+)$/.exec(text);
  if (match) return range("period", calendar, undefined, match[1]);

  // "1880–1885", "1880 - 1885", "1880-1885" (but not "1890-03-05"): a period.
  match =
    /^(.+?)\s*[–—]\s*(.+)$/.exec(text) ??
    /^(.+?)\s+-\s+(.+)$/.exec(text) ??
    /^(\d{3,4})-(\d{3,4})$/.exec(text);
  if (match) return range("period", calendar, match[1], match[2]);

  for (const [word, kind] of QUALIFIERS) {
    if (!text.startsWith(word)) continue;
    const rest = text.slice(word.length);
    // "ок" must not match the start of "октомври".
    if (!word.endsWith(".") && word !== "~" && !/^[\s\d]/.test(rest)) continue;
    return single(kind, calendar, rest.trim());
  }
  return single("plain", calendar, text);
}

function value(kind: DateKind, calendar: Calendar, start?: DatePart, end?: DatePart): DateValue {
  const result: DateValue = { kind };
  if (calendar === "julian") result.calendar = "julian";
  if (start) result.start = start;
  if (end) result.end = end;
  return result;
}

function single(kind: DateKind, calendar: Calendar, text: string): DateValue | NotADateReason {
  const part = parsePart(text, calendar);
  if (part === null) return "notRecognized";
  if (part === "invalid") return "noSuchDate";
  return value(kind, calendar, part);
}

function range(
  kind: "between" | "period",
  calendar: Calendar,
  startText: string | undefined,
  endText: string | undefined,
): DateValue | NotADateReason {
  const parts: (DatePart | undefined)[] = [];
  for (const text of [startText, endText]) {
    if (text === undefined) {
      parts.push(undefined);
      continue;
    }
    const part = parsePart(text, calendar);
    if (part === null) return "notRecognized";
    if (part === "invalid") return "noSuchDate";
    parts.push(part);
  }
  const [start, end] = parts;
  if (start && end && firstDay(calendar, start) > lastDay(calendar, end)) return "endBeforeStart";
  return value(kind, calendar, start, end);
}

const YEAR = /^\d{3,4}$/;
const SMALL = /^\d{1,2}$/;

/** The month of a token: a number, a name or a Roman numeral (13 stays 13: invalid). */
function monthOf(token: string): number | undefined {
  if (SMALL.test(token)) return Number(token);
  return MONTHS_BY_WORD.get(token);
}

function checked(calendar: Calendar, year: number, month?: number, day?: number): PartResult {
  if (year < 1) return "invalid";
  if (month === undefined) return { year };
  if (month < 1 || month > 12) return "invalid";
  if (day === undefined) return { year, month };
  if (day < 1 || day > daysInMonth(calendar, year, month)) return "invalid";
  return { year, month, day };
}

/** One date: "1890", "03.1890", "5.3.1890", "5 март 1890", "March 5, 1890", "1890-03-05". */
function parsePart(text: string, calendar: Calendar): PartResult {
  const iso = /^(\d{3,4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(text);
  if (iso) {
    const day = iso[3] === undefined ? undefined : Number(iso[3]);
    return checked(calendar, Number(iso[1]), Number(iso[2]), day);
  }

  // "1890 г.", "1890г", "1890 год.", "1890 година".
  const withoutYearWord = text.replace(/(\d)\s*(?:г|год|година)\.?$/, "$1");
  const tokens = withoutYearWord
    .split(/[\s.,/-]+/)
    .filter((token) => token !== "")
    // "5th", "1st": English ordinals.
    .map((token) => token.replace(/^(\d{1,2})(?:st|nd|rd|th)$/, "$1"));

  const last = tokens.at(-1);
  if (last === undefined || !YEAR.test(last)) return null;
  const year = Number(last);

  const [first = "", second = ""] = tokens;
  if (tokens.length === 1) return checked(calendar, year);
  if (tokens.length === 2) {
    const month = monthOf(first);
    return month === undefined ? null : checked(calendar, year, month);
  }
  if (tokens.length === 3) {
    if (SMALL.test(first)) {
      const month = monthOf(second);
      return month === undefined ? null : checked(calendar, year, month, Number(first));
    }
    // "March 5, 1890": a month name first.
    const month = MONTHS_BY_WORD.get(first);
    if (month !== undefined && SMALL.test(second)) {
      return checked(calendar, year, month, Number(second));
    }
  }
  return null;
}
