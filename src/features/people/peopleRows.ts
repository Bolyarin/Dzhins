import type { SortingState } from "@tanstack/react-table";
import type { PersonSummary } from "../../api/people";
import type { Label } from "../../api/relations";
import type { DateValue } from "../../lib/dates";
import { searchKey } from "../../lib/search";
import type { PersonClan } from "../clans/useClans";
import { storedValue } from "../settings/preferences";
import { allNameParts, formatName, type NameFormat } from "./names";

/** A row of the people list: the person plus what is worked out once per load. */
export interface PersonRow {
  person: PersonSummary;
  /** The name in the chosen format; "" for a person without a name. */
  displayName: string;
  /** The additional names, formatted and joined. */
  otherNames: string;
  /** All names of the person, ready for matching a search (see `lib/search.ts`). */
  searchKey: string;
  /** The dates of birth and death in the chosen date format; "" without one. */
  birthDate: string;
  deathDate: string;
  /** The person's labels by name (spec 5.12). */
  labels: Label[];
  /** The inherited clans first, then those given by hand (spec 5.13). */
  clans: readonly PersonClan[];
}

export function toRow(
  person: PersonSummary,
  format: NameFormat,
  formatDate: (value: DateValue | null | undefined) => string,
  labels: readonly Label[] = [],
  clans: readonly PersonClan[] = [],
): PersonRow {
  const otherNames = person.otherNames
    .map((name) => formatName(name, format))
    .filter((name) => name !== "")
    .join("; ");
  const everything = [person.name, ...person.otherNames].map(allNameParts).join(" ");
  return {
    person,
    displayName: formatName(person.name, format),
    otherNames,
    searchKey: searchKey(everything),
    birthDate: formatDate(person.birth?.date),
    deathDate: formatDate(person.death?.date),
    labels: labels.filter((label) => person.labels.includes(label.id)),
    clans,
  };
}

/** The list starts sorted by name, А to Я. */
export const DEFAULT_SORTING: SortingState = [{ id: "name", desc: false }];

/** Columns that can be switched on and off ("name" is always shown). Spec 6.3. */
export const OPTIONAL_COLUMNS = [
  "sex",
  "status",
  "prefix",
  "given",
  "patronymic",
  "surname",
  "birthSurname",
  "nickname",
  "otherNames",
  "birthDate",
  "birthPlace",
  "deathDate",
  "deathPlace",
  "labels",
  "clans",
  "connection",
  "updatedAt",
] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];
export type ColumnChoice = Record<OptionalColumn, boolean>;

export const DEFAULT_COLUMNS: ColumnChoice = {
  sex: true,
  status: true,
  prefix: false,
  given: false,
  patronymic: false,
  surname: false,
  birthSurname: false,
  nickname: false,
  otherNames: false,
  birthDate: true,
  birthPlace: true,
  deathDate: true,
  deathPlace: false,
  labels: false,
  clans: false,
  connection: false,
  updatedAt: false,
};

/** The chosen columns, remembered between sessions. */
export const peopleColumnsSetting = storedValue<ColumnChoice>(
  "dzhins.peopleColumns",
  DEFAULT_COLUMNS,
  (value) => {
    if (typeof value !== "object" || value === null) return undefined;
    const stored = value as Record<string, unknown>;
    const choice = { ...DEFAULT_COLUMNS };
    for (const column of OPTIONAL_COLUMNS) {
      if (typeof stored[column] === "boolean") choice[column] = stored[column];
    }
    return choice;
  },
);
