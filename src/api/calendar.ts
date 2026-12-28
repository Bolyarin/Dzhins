import { invoke } from "@tauri-apps/api/core";
import type { DateValue } from "../lib/dates";
import type { PersonBrief } from "./families";
import type { EventKind } from "./people";

/** The events that come back every year in the calendar (spec 6.15). */
export type CalendarKind = Extract<
  EventKind,
  "birth" | "death" | "civil_marriage" | "church_marriage"
>;

/** A birth, death or marriage with a known day and month. */
export interface CalendarEntry {
  /** The event. */
  id: number;
  kind: CalendarKind;
  /** One event for a civil and a church marriage. */
  bothRites: boolean;
  /** As entered: an old-style date stays old style. */
  date: DateValue;
  /** The new-style date of the event. */
  year: number;
  month: number;
  day: number;
  /** The person, or the partners of the couple. */
  people: PersonBrief[];
  /** The couple of a marriage. */
  family: number | null;
  /** A living person's birth, or the marriage of two living partners who have not
   * separated or divorced. */
  living: boolean;
}

export const calendarApi = {
  /** The entries whose new-style month is one of `months` (1–12), by month and day. */
  entries: (months: number[]) => invoke<CalendarEntry[]>("calendar", { months }),
};
