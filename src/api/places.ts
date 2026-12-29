import { invoke } from "@tauri-apps/api/core";
import type { DateValue } from "../lib/dates";
import type { HistoryState } from "./history";
import type { Edited, EventKind, NameFields } from "./people";

/** The types below mirror `src-tauri/src/tree/places.rs`. */

/** Place types (spec 5.5), from the smallest to the largest. */
export const PLACE_KINDS = [
  "hamlet",
  "village",
  "town",
  "municipality",
  "district",
  "province",
  "country",
  "other",
] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** Longest note on an old name, in characters (`MAX_NOTE_CHARS` on the Rust side). */
export const MAX_PLACE_NOTE_CHARS = 1000;

/** An old or other name of a place; `id` is null until it is saved. */
export interface PlaceName {
  id: number | null;
  name: string;
  /** When the name was used, usually a period ("до 1934"). */
  date: DateValue | null;
  note: string;
}

/** Everything the place form changes. */
export interface PlaceData {
  kind: PlaceKind;
  name: string;
  /** The place this one lies in. */
  parentId: number | null;
  /** Decimal degrees. */
  latitude: number | null;
  longitude: number | null;
  otherNames: PlaceName[];
  /** A formatted note (HTML; "" for none). */
  note: string;
}

/** An event that happened at a place. */
export interface PlaceUse {
  /** The person the event belongs to, or null for a couple's event. */
  personId: number | null;
  familyId: number | null;
  /** The main name of the person, or of each partner of the couple. */
  names: NameFields[];
  kind: EventKind;
  customKind: string;
  /** One event for a civil and a church marriage. */
  bothRites: boolean;
  date: DateValue | null;
}

/** An event at a place or at a place inside it, shown in the view of the place. */
export interface PlaceEvent {
  id: number;
  /** Where it happened: the place itself or a place inside it. */
  placeId: number;
  /** The person the event belongs to, or each partner of the couple. */
  people: { id: number; name: NameFields }[];
  kind: EventKind;
  customKind: string;
  /** One event for a civil and a church marriage. */
  bothRites: boolean;
  date: DateValue | null;
}

export interface Place extends PlaceData {
  id: number;
  /** The events at this place, by date. */
  usage: PlaceUse[];
}

/** A place in the list of places and in the suggestions while typing. */
export interface PlaceSummary {
  id: number;
  parentId: number | null;
  kind: PlaceKind;
  name: string;
  otherNames: string[];
  latitude: number | null;
  longitude: number | null;
  /** In how many events the place is used. */
  eventCount: number;
}

export const placesApi = {
  list: () => invoke<PlaceSummary[]>("list_places"),
  get: (id: number) => invoke<Place>("get_place", { id }),
  /** The events at a place and at every place inside it, by date (undated last). */
  events: (id: number) => invoke<PlaceEvent[]>("place_events", { id }),
  create: (place: PlaceData) => invoke<Edited<number>>("create_place", { place }),
  update: (id: number, place: PlaceData) => invoke<HistoryState>("update_place", { id, place }),
  delete: (id: number) => invoke<HistoryState>("delete_place", { id }),
  /** The user's own event types used so far. */
  customEventKinds: () => invoke<string[]>("custom_event_kinds"),
};
