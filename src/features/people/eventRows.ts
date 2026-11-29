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
    place: NO_PLACE,
    description: "",
    note: "",
    citations: [],
  };
}

/** The event to save: the date read from the text, a typed place sent as a new one. */
export function eventFromRow(row: EventRow): EventData {
  const typed = row.place.text.trim();
  return {
    id: row.id,
    kind: row.kind,
    customKind: row.kind === "other" ? row.customKind : "",
    date: textToDate(row.dateText),
    place: row.place.id !== null ? { id: row.place.id } : typed ? { new: typed } : null,
    description: row.description,
    note: row.note,
    citations: citationsFromRows(row.citations),
  };
}
