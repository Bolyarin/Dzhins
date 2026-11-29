import type { EventData, EventKind } from "../../api/people";
import type { DateValue } from "../../lib/dates";
import { dateToText, textToDate } from "../dates/dateFormat";
import { NO_PLACE, type PlaceValue } from "../places/placeValue";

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
}

export function eventToRow(
  event: EventData,
  key: number,
  formatDate: (value: DateValue) => string,
): EventRow {
  return {
    key,
    id: event.id,
    kind: event.kind,
    customKind: event.customKind,
    dateText: dateToText(event.date, formatDate),
    place: event.place && "id" in event.place ? { id: event.place.id, text: "" } : NO_PLACE,
    description: event.description,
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
  };
}
