import type { TFunction } from "i18next";
import type { MediaKind, MediaSummary } from "../../api/media";
import { compareText } from "../../lib/collation";
import { matchesKeys, queryKeys, searchKey } from "../../lib/search";

export const MEDIA_SORTS = ["added", "title", "date"] as const;
export type MediaSort = (typeof MEDIA_SORTS)[number];

export interface MediaFilter {
  query: string;
  kind: MediaKind | "all";
  unlinkedOnly: boolean;
  sort: MediaSort;
}

export const DEFAULT_FILTER: MediaFilter = {
  query: "",
  kind: "all",
  unlinkedOnly: false,
  sort: "added",
};

/** What the gallery shows as the name of a media item: its title or its file name. */
export function mediaTitle(media: { title: string; fileName: string }): string {
  return media.title || media.fileName;
}

export interface MediaItem {
  media: MediaSummary;
  searchKey: string;
}

export function buildMediaItems(list: readonly MediaSummary[]): MediaItem[] {
  return list.map((media) => ({
    media,
    searchKey: searchKey(`${media.title} ${media.fileName} ${media.description}`),
  }));
}

/** The media matching the filter, in its order (spec 6.8). */
export function filterMedia(items: readonly MediaItem[], filter: MediaFilter): MediaSummary[] {
  const keys = queryKeys(filter.query);
  const shown = items
    .filter(
      ({ media, searchKey: key }) =>
        (filter.kind === "all" || media.kind === filter.kind) &&
        (!filter.unlinkedOnly || media.linkCount === 0) &&
        (keys.length === 0 || matchesKeys(key, keys)),
    )
    .map((item) => item.media);
  const byTitle = (a: MediaSummary, b: MediaSummary) =>
    compareText(mediaTitle(a), mediaTitle(b)) || a.id - b.id;
  switch (filter.sort) {
    case "added":
      return shown.sort((a, b) => b.addedAt - a.addedAt || b.id - a.id);
    case "title":
      return shown.sort(byTitle);
    case "date":
      return shown.sort((a, b) => {
        if (a.dateSort === null || b.dateSort === null) {
          if (a.dateSort !== b.dateSort) return a.dateSort === null ? 1 : -1;
          return byTitle(a, b);
        }
        return a.dateSort - b.dateSort || byTitle(a, b);
      });
  }
}

const UNITS = ["b", "kb", "mb", "gb"] as const;

/** "2,4 MB" in the language of the UI. */
export function formatSize(bytes: number, t: TFunction): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = unit === 0 || value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return t(`media.size.${UNITS[unit] ?? "gb"}`, { value: rounded });
}
