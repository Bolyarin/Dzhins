import { invoke } from "@tauri-apps/api/core";
import type { DateValue } from "../lib/dates";
import type { HistoryState } from "./history";
import type { Edited, EventKind, NameFields, PlaceRef } from "./people";

/** The types below mirror `src-tauri/src/tree/media.rs`. */

export const MEDIA_KINDS = ["photo", "document", "audio", "video", "other"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Longest title of a media item, in characters (`MAX_DETAIL_CHARS`). */
export const MAX_MEDIA_TITLE_CHARS = 1000;

/** Longest description, in characters (`MAX_DESCRIPTION_CHARS`). */
export const MAX_MEDIA_DESCRIPTION_CHARS = 1000;

/** The record a media item is connected with. */
export type MediaOwner =
  | { person: number }
  | { family: number }
  | { event: number }
  | { source: number }
  | { place: number };

/** Crop coordinates are in ten-thousandths of the picture's width or height. */
export const CROP_SCALE = 10_000;

/** The square cut out of a picture for a profile photo. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const FULL_CROP: Crop = { x: 0, y: 0, width: CROP_SCALE, height: CROP_SCALE };

/** A file copied into the tree that is not a media item yet. */
export interface StoredFile {
  fileId: number;
  fileName: string;
  kind: MediaKind;
}

/** Everything the media form changes. */
export interface MediaData {
  kind: MediaKind;
  title: string;
  date: DateValue | null;
  place: PlaceRef | null;
  description: string;
  /** A formatted note (HTML). */
  note: string;
  /** The records the media item is connected with, in the order they were added. */
  links: MediaOwner[];
  /** The people marked on the photo (each also in `links`). */
  tags: PhotoTag[];
}

/** A person marked on a photo (spec 5.8): a rectangle in ten-thousandths, like a crop. */
export interface PhotoTag {
  personId: number;
  area: Crop;
}

export interface FileInfo {
  /** For the `media:` URLs. */
  key: string;
  size: number;
  mime: string;
  width: number | null;
  height: number | null;
  thumbnail: boolean;
  /** Whether the app can show the picture. */
  viewable: boolean;
}

/** A record a media item is connected with, described. */
export interface LinkInfo {
  owner: MediaOwner;
  /** The person whose profile shows the record (for a couple: the first partner). */
  personId: number | null;
  /** The main name of the person, or of each partner of the couple. */
  names: NameFields[];
  eventKind: EventKind | null;
  eventCustomKind: string;
  eventBothRites: boolean;
  eventDate: DateValue | null;
  /** For a source or a place. */
  title: string;
}

export interface Media extends MediaData {
  id: number;
  fileName: string;
  addedAt: number;
  file: FileInfo;
  /** The records of `links`, described. */
  linkInfo: LinkInfo[];
}

export interface MediaSummary {
  id: number;
  kind: MediaKind;
  title: string;
  fileName: string;
  date: DateValue | null;
  dateSort: number | null;
  description: string;
  addedAt: number;
  key: string;
  thumbnail: boolean;
  size: number;
  linkCount: number;
  /** The size of a picture in pixels. */
  width: number | null;
  height: number | null;
  /** In a person's media row: where the person is marked on the photo. */
  tag: Crop | null;
}

/** The profile photo of a person. */
export interface ProfilePhoto {
  mediaId: number;
  key: string;
  crop: Crop;
}

export interface PhotoChoice {
  mediaId: number;
  crop: Crop;
}

export const mediaApi = {
  list: () => invoke<MediaSummary[]>("list_media"),
  get: (id: number) => invoke<Media>("get_media", { id }),
  ofOwners: (owners: MediaOwner[]) => invoke<MediaSummary[][]>("owner_media", { owners }),
  storeFile: (path: string) => invoke<StoredFile>("store_media_file", { path }),
  create: (files: StoredFile[], owner: MediaOwner | null) =>
    invoke<Edited<number[]>>("create_media", { files, owner }),
  update: (id: number, media: MediaData) => invoke<HistoryState>("update_media", { id, media }),
  delete: (id: number) => invoke<HistoryState>("delete_media", { id }),
  link: (ids: number[], owner: MediaOwner) => invoke<HistoryState>("link_media", { ids, owner }),
  unlink: (id: number, owner: MediaOwner) => invoke<HistoryState>("unlink_media", { id, owner }),
  setProfilePhoto: (personId: number, photo: PhotoChoice | null) =>
    invoke<HistoryState>("set_profile_photo", { personId, photo }),
  linkTargets: (personId: number) => invoke<LinkInfo[]>("media_link_targets", { personId }),
  open: (id: number) => invoke<void>("open_media", { id }),
  save: (id: number, path: string) => invoke<void>("save_media", { id, path }),
  exportAll: (folder: string) => invoke<number>("export_media", { folder }),
};

/** Where the `media:` protocol is: Windows shows custom protocols as http hosts. */
function mediaBase(): string {
  return navigator.userAgent.includes("Windows") ? "http://media.localhost/" : "media://localhost/";
}

/** URLs of the pictures served by `src-tauri/src/media_protocol.rs`. */
export const mediaUrls = {
  thumbnail: (key: string) => `${mediaBase()}thumb/${key}`,
  view: (key: string) => `${mediaBase()}view/${key}`,
  avatar: (key: string, crop: Crop) =>
    `${mediaBase()}avatar/${key}/${crop.x},${crop.y},${crop.width},${crop.height}`,
};

/** Two owners are the same record. */
export function sameOwner(a: MediaOwner, b: MediaOwner): boolean {
  return ownerKey(a) === ownerKey(b);
}

/** "person:3", for keys and comparisons. */
export function ownerKey(owner: MediaOwner): string {
  const [kind, id] = Object.entries(owner)[0] as [string, number];
  return `${kind}:${id}`;
}
