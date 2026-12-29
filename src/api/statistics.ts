import { invoke } from "@tauri-apps/api/core";
import type { PersonBrief } from "./families";
import type { LabelColor } from "./relations";

export interface SexCounts {
  male: number;
  female: number;
  other: number;
  unknown: number;
}

/** A name and how many people have it. */
export interface NameCount {
  /** The name; for a surname with both forms in the tree, the male form first. */
  forms: string[];
  count: number;
}

/** An average age at death. */
export interface Average {
  /** In years, to one decimal. */
  years: number;
  /** Of how many people. */
  people: number;
}

export interface CenturyAverage {
  /** The first year of the century: 1800 for 1800–1899. */
  from: number;
  average: Average;
}

export interface LongLife {
  person: PersonBrief;
  /** Age at death. */
  years: number;
}

export interface DecadeCount {
  /** The first year of the decade: 1890 for 1890–1899. */
  from: number;
  count: number;
}

/** A clan and how many people have it. */
export interface ClanCount {
  id: number;
  name: string;
  color: LabelColor;
  people: number;
  men: number;
  women: number;
  living: number;
}

/** The statistics of the whole tree (spec 6.16). */
export interface Statistics {
  people: number;
  bySex: SexCounts;
  living: number;
  deceased: number;
  /** Couples with at least one partner. */
  couples: number;
  /** Children per couple, to one decimal; null without couples. */
  childrenPerCouple: number | null;
  places: number;
  sources: number;
  media: number;
  maleNames: NameCount[];
  femaleNames: NameCount[];
  surnames: NameCount[];
  lifespan: Average | null;
  maleLifespan: Average | null;
  femaleLifespan: Average | null;
  lifespanByCentury: CenturyAverage[];
  oldest: LongLife[];
  /** Every decade from the earliest birth to the latest, empty ones included. */
  birthsByDecade: DecadeCount[];
  /** Every clan, also one that nobody has, by id. A person with two counts in both. */
  clans: ClanCount[];
  withoutClan: number;
}

export const statisticsApi = {
  get: () => invoke<Statistics>("statistics"),
};
