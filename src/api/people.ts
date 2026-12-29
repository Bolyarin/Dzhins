import { invoke } from "@tauri-apps/api/core";
import type { DateValue } from "../lib/dates";
import type { HistoryState } from "./history";
import type { ProfilePhoto } from "./media";
import type { CitationData } from "./sources";

/** The types below mirror `src-tauri/src/tree/people.rs` and `events.rs`. */

export const SEXES = ["male", "female", "other", "unknown"] as const;
export type Sex = (typeof SEXES)[number];

export const LIVING_STATUSES = ["auto", "living", "deceased"] as const;
export type LivingStatus = (typeof LIVING_STATUSES)[number];

export const OTHER_NAME_KINDS = [
  "birth",
  "married",
  "adopted",
  "latin",
  "alias",
  "religious",
  "other",
] as const;
export type OtherNameKind = (typeof OTHER_NAME_KINDS)[number];

/** The parts of a name. Any of them may be empty. */
export interface NameFields {
  prefix: string;
  given: string;
  patronymic: string;
  surname: string;
  birthSurname: string;
  nickname: string;
  suffix: string;
}

export const NAME_PARTS = [
  "prefix",
  "given",
  "patronymic",
  "surname",
  "birthSurname",
  "nickname",
  "suffix",
] as const satisfies readonly (keyof NameFields)[];

/** Longest value of a name part, in characters (`MAX_FIELD_CHARS` on the Rust side). */
export const MAX_NAME_PART_CHARS = 200;

export function emptyName(): NameFields {
  return {
    prefix: "",
    given: "",
    patronymic: "",
    surname: "",
    birthSurname: "",
    nickname: "",
    suffix: "",
  };
}

/** An additional name; `id` is null until it is saved. */
export interface OtherName {
  id: number | null;
  kind: OtherNameKind;
  name: NameFields;
  /** When the name was used, e.g. "от 1912". */
  date: DateValue | null;
  citations: CitationData[];
}

/** Event types of a person (spec 5.3), in the order the "add event" menu shows them. */
export const PERSON_EVENT_KINDS = [
  "birth",
  "baptism",
  "death",
  "burial",
  "education",
  "occupation",
  "residence",
  "migration",
  "military",
  "religion",
  "award",
  "other",
] as const;

/** Event types of a couple (spec 5.3). */
export const COUPLE_EVENT_KINDS = [
  "engagement",
  "civil_marriage",
  "church_marriage",
  "separation",
  "divorce",
  "other",
] as const;

export type EventKind = (typeof PERSON_EVENT_KINDS)[number] | (typeof COUPLE_EVENT_KINDS)[number];

/** Longest event description, in characters (`MAX_DESCRIPTION_CHARS` on the Rust side). */
export const MAX_DESCRIPTION_CHARS = 1000;

/**
 * The place of an event: one that exists, or a new one typed as a comma-separated path
 * ("с. Баня, обл. Пловдив, България"), created when the person is saved.
 */
export type PlaceRef = { id: number } | { new: string };

/** An event; `id` is null until it is saved. */
export interface EventData {
  id: number | null;
  kind: EventKind;
  /** The user's own type for kind "other" (e.g. "Кумство"). */
  customKind: string;
  date: DateValue | null;
  /** "14:30"; only with an exact date. */
  time: string | null;
  /** When a birth was registered. */
  registered: DateValue | null;
  /** One event for a civil and a church marriage. */
  bothRites: boolean;
  place: PlaceRef | null;
  description: string;
  /** A formatted note (HTML; "" for none). */
  note: string;
  citations: CitationData[];
}

/** Everything the edit form changes. */
export interface PersonData {
  sex: Sex;
  living: LivingStatus;
  name: NameFields;
  otherNames: OtherName[];
  /** By date, the undated ones last. */
  events: EventData[];
  /** A formatted note (HTML; "" for none). */
  note: string;
  /** Sources of the person as a whole. */
  citations: CitationData[];
  /** Sources of the main name. */
  nameCitations: CitationData[];
}

/** Marks of people not connected to the main tree (spec 6.3; `tree/connections.rs`). */
export const CONNECTION_MARKS = ["unconnected", "separateBranch"] as const;
export type ConnectionMark = (typeof CONNECTION_MARKS)[number];

export interface Person extends PersonData {
  id: number;
  updatedAt: number;
  /** Changed with `mediaApi.setProfilePhoto`, not with the form. */
  photo: ProfilePhoto | null;
  /** Label ids (spec 5.12), changed with `relationsApi.setPersonLabels`. */
  labels: number[];
  /** Worked out from the families; null for the people of the main tree. */
  connection: ConnectionMark | null;
}

/** The date and place of a birth or a death, for the people list. */
export interface EventSummary {
  date: DateValue | null;
  time: string | null;
  /** Where the date sorts (a Julian day number); null without a date or for free text. */
  sortDay: number | null;
  /** The full name of the place ("Баня, Пловдив, България"); "" without a place. */
  place: string;
}

/** A row of the people list. */
export interface PersonSummary {
  id: number;
  sex: Sex;
  deceased: boolean;
  name: NameFields;
  otherNames: NameFields[];
  /** The first birth and the first death (by date). */
  birth: EventSummary | null;
  death: EventSummary | null;
  /** Milliseconds since the Unix epoch. */
  updatedAt: number;
  /** Label ids (spec 5.12). */
  labels: number[];
  /** Null for the people of the main tree. */
  connection: ConnectionMark | null;
}

/** Who the quick buttons add to the chosen people (spec 4.4). */
export const SELECTION_STEPS = ["ancestors", "descendants", "partners"] as const;
export type SelectionStep = (typeof SELECTION_STEPS)[number];

/** The result of a change plus the new state of the undo/redo buttons. */
export interface Edited<T> {
  value: T;
  history: HistoryState;
}

export const peopleApi = {
  list: () => invoke<PersonSummary[]>("list_people"),
  /** The person the family view starts from (spec 5.11). */
  mainPerson: () => invoke<number | null>("main_person"),
  setMainPerson: (personId: number | null) => invoke<HistoryState>("set_main_person", { personId }),
  get: (id: number) => invoke<Person>("get_person", { id }),
  create: (person: PersonData) => invoke<Edited<number>>("create_person", { person }),
  update: (id: number, person: PersonData) => invoke<HistoryState>("update_person", { id, person }),
  delete: (id: number) => invoke<HistoryState>("delete_person", { id }),
  /** The given people who still exist, plus who `add` brings; null: nobody else. */
  extendSelection: (people: number[], add: SelectionStep | null) =>
    invoke<number[]>("extend_selection", { people, add }),
  /** Development only: adds made-up people. */
  addSamples: (count: number) => invoke<HistoryState>("add_sample_people", { count }),
};
