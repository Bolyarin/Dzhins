/**
 * Dates as entered by the user (spec 5.4). Mirrors `src-tauri/src/tree/dates.rs`, which
 * checks them, stores them and works out the sort day.
 */

export const DATE_KINDS = [
  "plain",
  "about",
  "calculated",
  "estimated",
  "before",
  "after",
  "between",
  "period",
  "text",
] as const;
export type DateKind = (typeof DATE_KINDS)[number];

/** New style (Gregorian) or old style (Julian; Bulgaria switched in 1916). */
export type Calendar = "gregorian" | "julian";

/** A year, optionally with a month (1–12), optionally with a day. */
export interface DatePart {
  year: number;
  month?: number;
  day?: number;
}

/**
 * Which fields are set depends on `kind`: one date in `start` (plain, about, …, after),
 * a range in `start` and `end` (a period may lack one of them), or only `text`.
 * A missing `calendar` means new style.
 */
export interface DateValue {
  kind: DateKind;
  calendar?: Calendar;
  start?: DatePart;
  end?: DatePart;
  text?: string;
}

/** Longest free-text date, in characters (`MAX_DATE_TEXT_CHARS` on the Rust side). */
export const MAX_DATE_TEXT_CHARS = 200;
