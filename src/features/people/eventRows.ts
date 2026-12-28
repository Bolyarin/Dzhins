import type { EventData, EventKind } from "../../api/people";
import type { DateValue } from "../../lib/dates";
import { dateToText, textToDate } from "../dates/dateFormat";
import { NO_PLACE, type PlaceValue } from "../places/placeValue";
import { citationsFromRows, citationToRow, type CitationRow } from "../sources/citationRows";

/** An event as the form keeps it: the date as typed, the place as chosen or typed. */
export interface EventRow {
  /** Keeps React rows stable before saving. */
  key: number;
  id: number | null;
  kind: EventKind;
  customKind: string;
  dateText: string;
  /** The time as typed; kept while the date is not exact, but then not saved. */
  time: string;
  /** For a birth: when it was registered, as typed. */
  registeredText: string;
  /** For a marriage: both civil and church. */
  bothRites: boolean;
  /** A saved place has its id and gets its full name from the place index. */
  place: PlaceValue;
  description: string;
  /** A formatted note (HTML). */
  note: string;
  citations: CitationRow[];
}

export function eventToRow(
  event: EventData,
  newKey: () => number,
  formatDate: (value: DateValue) => string,
): EventRow {
  return {
    key: newKey(),
    id: event.id,
    kind: event.kind,
    customKind: event.customKind,
    dateText: dateToText(event.date, formatDate),
    time: event.time ?? "",
    registeredText: dateToText(event.registered, formatDate),
    bothRites: event.bothRites,
    place: event.place && "id" in event.place ? { id: event.place.id, text: "" } : NO_PLACE,
    description: event.description,
    note: event.note,
    citations: event.citations.map((citation) => citationToRow(citation, newKey(), formatDate)),
  };
}

export function newEventRow(kind: EventKind, key: number): EventRow {
  return {
    key,
    id: null,
    kind,
    customKind: "",
    dateText: "",
    time: "",
    registeredText: "",
    bothRites: false,
    place: NO_PLACE,
    description: "",
    note: "",
    citations: [],
  };
}

/** Whether an event can have a time: only on a known day. */
export function isExactDate(date: DateValue | null): boolean {
  return date?.kind === "plain" && date.start?.day !== undefined;
}

/**
 * A typed 24-hour time as "HH:MM": "9:30", "09.30" and "0930" are all "09:30". An empty text
 * gives "", one that is not a time gives null.
 */
export function parseTime(text: string): string | null {
  const typed = text.trim();
  if (!typed) return "";
  const [, hours, minutes] = /^(\d{1,2})[:.]?(\d{2})$/.exec(typed) ?? [];
  if (!hours || !minutes || Number(hours) > 23 || Number(minutes) > 59) return null;
  return `${hours.padStart(2, "0")}:${minutes}`;
}

export function isMarriage(kind: EventKind): boolean {
  return kind === "civil_marriage" || kind === "church_marriage";
}

/** The event to save: the date read from the text, a typed place sent as a new one. */
export function eventFromRow(row: EventRow): EventData {
  const typed = row.place.text.trim();
  const date = textToDate(row.dateText);
  return {
    id: row.id,
    kind: row.kind,
    customKind: row.kind === "other" ? row.customKind : "",
    date,
    time: isExactDate(date) ? (parseTime(row.time) ?? row.time) || null : null,
    registered: row.kind === "birth" ? textToDate(row.registeredText) : null,
    bothRites: isMarriage(row.kind) && row.bothRites,
    place: row.place.id !== null ? { id: row.place.id } : typed ? { new: typed } : null,
    description: row.description,
    note: row.note,
    citations: citationsFromRows(row.citations),
  };
}
