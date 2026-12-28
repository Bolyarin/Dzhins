import { invoke } from "@tauri-apps/api/core";
import type { DateValue } from "../lib/dates";
import type { HistoryState } from "./history";
import type { Edited, EventKind, NameFields } from "./people";

/** The types below mirror `src-tauri/src/tree/sources.rs`. */

/** A record chosen from a list, or a new one typed by its title or name (created on save). */
export type NamedRef = { id: number } | { new: string };

/** Reliability of a citation (GEDCOM QUAY): 3 primary … 0 unreliable. */
export const RELIABILITIES = [3, 2, 1, 0] as const;
export type Reliability = (typeof RELIABILITIES)[number];

/** Longest short text of a citation or a source, in characters (`MAX_DETAIL_CHARS`). */
export const MAX_DETAIL_CHARS = 1000;

/** A reference to a source from a person, a name, an event or a couple. */
export interface CitationData {
  id: number | null;
  source: NamedRef;
  /** Page or other details. */
  page: string;
  date: DateValue | null;
  reliability: Reliability | null;
  /** A short note without formatting. */
  note: string;
}

export interface SourceData {
  title: string;
  author: string;
  /** Description or edition. */
  publication: string;
  repository: NamedRef | null;
  /** A formatted note (HTML). */
  note: string;
}

export type CitedRecord = "person" | "name" | "event" | "family";

/** A citation of a source, as the source form lists it. */
export interface CitationUse {
  citationId: number;
  page: string;
  date: DateValue | null;
  reliability: Reliability | null;
  record: CitedRecord;
  /** The person whose profile shows the citation (for a couple: the first partner). */
  personId: number | null;
  /** The main name of the person, or of each partner of the couple. */
  names: NameFields[];
  /** For a cited name: the name and its kind ("main", "birth", …). */
  name: NameFields | null;
  nameKind: string | null;
  /** For a cited event. */
  eventKind: EventKind | null;
  eventCustomKind: string;
  eventBothRites: boolean;
  eventDate: DateValue | null;
}

export interface Source extends SourceData {
  id: number;
  usage: CitationUse[];
}

export interface SourceSummary {
  id: number;
  title: string;
  author: string;
  publication: string;
  repositoryId: number | null;
  citationCount: number;
}

export interface RepositoryData {
  name: string;
  address: string;
  /** A formatted note (HTML). */
  note: string;
}

export interface Repository extends RepositoryData {
  id: number;
  /** The ids of its sources, by title. */
  sources: number[];
}

export interface RepositorySummary {
  id: number;
  name: string;
  address: string;
  sourceCount: number;
}

export const sourcesApi = {
  list: () => invoke<SourceSummary[]>("list_sources"),
  get: (id: number) => invoke<Source>("get_source", { id }),
  create: (source: SourceData) => invoke<Edited<number>>("create_source", { source }),
  update: (id: number, source: SourceData) => invoke<HistoryState>("update_source", { id, source }),
  delete: (id: number) => invoke<HistoryState>("delete_source", { id }),
  listRepositories: () => invoke<RepositorySummary[]>("list_repositories"),
  getRepository: (id: number) => invoke<Repository>("get_repository", { id }),
  createRepository: (repository: RepositoryData) =>
    invoke<Edited<number>>("create_repository", { repository }),
  updateRepository: (id: number, repository: RepositoryData) =>
    invoke<HistoryState>("update_repository", { id, repository }),
  deleteRepository: (id: number) => invoke<HistoryState>("delete_repository", { id }),
};
