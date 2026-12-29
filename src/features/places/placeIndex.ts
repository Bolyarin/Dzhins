import type { PlaceSummary } from "../../api/places";
import { compareText } from "../../lib/collation";
import { matchesKeys, queryKeys, searchKey } from "../../lib/search";

/** A place with what is worked out once per load. */
export interface PlaceItem {
  place: PlaceSummary;
  /** The full name: "Баня, Пловдив, България". */
  title: string;
  /** All names of the place and its title, ready for matching a search. */
  searchKey: string;
  /** The events at the place and at every place inside it, at any depth. */
  totalEvents: number;
}

/** All places of the tree, for the "Places" view and the place suggestions. */
export interface PlaceIndex {
  /** Sorted by title. */
  items: PlaceItem[];
  byId: ReadonlyMap<number, PlaceItem>;
  /** The places inside each place (null: the top level), sorted by name. */
  children: ReadonlyMap<number | null, PlaceItem[]>;
}

/** A full name never walks up more levels than this, even if the data is broken. */
const MAX_LEVELS = 20;

export function buildPlaceIndex(places: readonly PlaceSummary[]): PlaceIndex {
  const summaries = new Map(places.map((place) => [place.id, place]));
  const titleOf = (place: PlaceSummary) => {
    const parts = [place.name];
    let parent = place.parentId === null ? undefined : summaries.get(place.parentId);
    while (parent && parts.length < MAX_LEVELS) {
      parts.push(parent.name);
      parent = parent.parentId === null ? undefined : summaries.get(parent.parentId);
    }
    return parts.join(", ");
  };

  const totals = new Map<number, number>();
  for (const place of places) {
    // Each place counts once for itself and for every place around it, even if the data has a loop.
    const counted = new Set<number>();
    let current: PlaceSummary | undefined = place;
    while (current && !counted.has(current.id)) {
      counted.add(current.id);
      totals.set(current.id, (totals.get(current.id) ?? 0) + place.eventCount);
      current = current.parentId === null ? undefined : summaries.get(current.parentId);
    }
  }

  const items = places.map((place) => {
    const title = titleOf(place);
    return {
      place,
      title,
      searchKey: searchKey([title, ...place.otherNames].join(" ")),
      totalEvents: totals.get(place.id) ?? place.eventCount,
    };
  });
  const byId = new Map(items.map((item) => [item.place.id, item]));
  const children = new Map<number | null, PlaceItem[]>();
  for (const item of items) {
    // A parent that is missing (should not happen) puts the place at the top level.
    const parentId =
      item.place.parentId !== null && byId.has(item.place.parentId) ? item.place.parentId : null;
    const siblings = children.get(parentId);
    if (siblings) siblings.push(item);
    else children.set(parentId, [item]);
  }
  for (const siblings of children.values()) {
    siblings.sort((a, b) => compareText(a.place.name, b.place.name));
  }
  items.sort((a, b) => compareText(a.title, b.title));
  return { items, byId, children };
}

/** Places whose names (any of them, also the old ones) contain every word of the query. */
export function findPlaces(index: PlaceIndex, query: string): PlaceItem[] {
  const keys = queryKeys(query);
  return keys.length
    ? index.items.filter((item) => matchesKeys(item.searchKey, keys))
    : index.items;
}

/** A place and every place inside it, at any depth. */
export function placeAndDescendants(index: PlaceIndex, id: number): Set<number> {
  const found = new Set<number>([id]);
  const stack = [id];
  while (stack.length) {
    const current = stack.pop() as number;
    for (const child of index.children.get(current) ?? []) {
      if (!found.has(child.place.id)) {
        found.add(child.place.id);
        stack.push(child.place.id);
      }
    }
  }
  return found;
}

const normalizedTitle = (text: string) =>
  text
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== "")
    .join(", ");

/** The place whose full name is exactly `text` (ignoring case and spaces), if any. */
export function exactPlace(index: PlaceIndex, text: string): PlaceItem | undefined {
  const wanted = normalizedTitle(text);
  if (wanted === "") return undefined;
  return index.items.find((item) => normalizedTitle(item.title) === wanted);
}
