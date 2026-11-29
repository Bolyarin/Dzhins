import { invoke } from "@tauri-apps/api/core";
import type { HistoryState } from "./history";

/** The types below mirror `src-tauri/src/tree/people.rs`. */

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
}

/** Everything the edit form changes. */
export interface PersonData {
  sex: Sex;
  living: LivingStatus;
  name: NameFields;
  otherNames: OtherName[];
}

export interface Person extends PersonData {
  id: number;
  updatedAt: number;
}

/** A row of the people list. */
export interface PersonSummary {
  id: number;
  sex: Sex;
  deceased: boolean;
  name: NameFields;
  otherNames: NameFields[];
  /** Milliseconds since the Unix epoch. */
  updatedAt: number;
}

/** The result of a change plus the new state of the undo/redo buttons. */
export interface Edited<T> {
  value: T;
  history: HistoryState;
}

export const peopleApi = {
  list: () => invoke<PersonSummary[]>("list_people"),
  get: (id: number) => invoke<Person>("get_person", { id }),
  create: (person: PersonData) => invoke<Edited<number>>("create_person", { person }),
  update: (id: number, person: PersonData) => invoke<HistoryState>("update_person", { id, person }),
  delete: (id: number) => invoke<HistoryState>("delete_person", { id }),
  /** Development only: adds made-up people. */
  addSamples: (count: number) => invoke<HistoryState>("add_sample_people", { count }),
};
