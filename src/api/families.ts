import { invoke } from "@tauri-apps/api/core";
import type { ProfilePhoto } from "./media";
import type { DateValue } from "../lib/dates";
import type { HistoryState } from "./history";
import type { Edited, EventData, NameFields, PersonData, Sex } from "./people";
import type { CitationData } from "./sources";

/** The types below mirror `src-tauri/src/tree/families.rs`. */

export const FAMILY_KINDS = ["marriage", "civil_union", "cohabitation", "unknown"] as const;
export type FamilyKind = (typeof FAMILY_KINDS)[number];

/** How a child is related to one of the partners of its family. */
export const CHILD_RELATIONS = ["biological", "adopted", "step", "foster", "unknown"] as const;
export type ChildRelation = (typeof CHILD_RELATIONS)[number];

/** Whether a child takes the clans of a father; "auto" goes by the relation (spec 5.13). */
export const CLAN_INHERITS = ["auto", "on", "off"] as const;
export type ClanInherit = (typeof CLAN_INHERITS)[number];

/** What the quick-add buttons add (spec 6.4). */
export const RELATIVE_KINDS = ["father", "mother", "partner", "child", "sibling"] as const;
export type RelativeKind = (typeof RELATIVE_KINDS)[number];

export interface ChildData {
  personId: number;
  /** The relation to partner 1. */
  relation1: ChildRelation;
  /** The relation to partner 2. */
  relation2: ChildRelation;
  /** Whether the child takes the clans of partner 1. */
  inherit1: ClanInherit;
  /** Whether the child takes the clans of partner 2. */
  inherit2: ClanInherit;
}

/** Everything the family form changes. */
export interface FamilyData {
  kind: FamilyKind;
  partner1: number | null;
  partner2: number | null;
  events: EventData[];
  /** By birth. */
  children: ChildData[];
  /** A formatted note (HTML; "" for none). */
  note: string;
  citations: CitationData[];
}

export interface Family extends FamilyData {
  id: number;
}

/** Enough about a person to show them among relatives. */
export interface PersonBrief {
  id: number;
  sex: Sex;
  name: NameFields;
  birth: DateValue | null;
  death: DateValue | null;
  /** Where the first birth took place, or "". */
  birthPlace: string;
  /** The time ("HH:MM") and the date of registration of that birth. */
  birthTime: string | null;
  birthRegistered: DateValue | null;
  /** Whether the person counts as deceased (spec 5.1). */
  deceased: boolean;
  photo: ProfilePhoto | null;
}

export interface ChildBrief {
  person: PersonBrief;
  relation1: ChildRelation;
  relation2: ChildRelation;
}

export interface FamilyBrief {
  id: number;
  kind: FamilyKind;
  partner1: PersonBrief | null;
  partner2: PersonBrief | null;
  /** The couple's first dated event (usually the marriage). */
  date: DateValue | null;
  /** By birth. */
  children: ChildBrief[];
}

export interface SiblingBrief {
  person: PersonBrief;
  /** A child of another couple of the father or the mother. */
  half: boolean;
  /** By birth, seen from the person; unknown when one of the two has no birth date. */
  position: "older" | "younger" | "unknown";
}

/** The relatives of one person (spec 6.4). */
export interface PersonFamily {
  /** The person themself. */
  person: PersonBrief;
  parents: FamilyBrief[];
  /** By date. */
  couples: FamilyBrief[];
  /** By birth. */
  siblings: SiblingBrief[];
}

/** A person in the ancestor chart with their parents (spec 6.11). */
export interface AncestorNode {
  person: PersonBrief;
  /** The father (or the first parent) first, then the mother. */
  parents: AncestorNode[];
  /** The chart stops here, but the person has parents. */
  hasMore: boolean;
}

/** A person in the descendant chart with their partners and children (spec 6.11). */
export interface DescendantNode {
  person: PersonBrief;
  /** By the date of the couple. */
  partners: PersonBrief[];
  /** Couple by couple and by birth. */
  children: DescendantNode[];
  /** The chart stops here, but the person has children. */
  hasMore: boolean;
}

/** Everyone connected to a person (spec 6.13; `WholeTree` on the Rust side). */
export interface WholeTree {
  /** The person first. */
  people: PersonBrief[];
  families: { id: number; partners: number[]; children: number[] }[];
}

/** How the owner of an event is related to the timeline's person (spec 6.14). */
export type TimelineRelation =
  "own" | "couple" | "parent" | "sibling" | "partner" | "child" | "grandchild";

export interface TimelineEvent {
  id: number;
  kind: EventData["kind"];
  customKind: string;
  date: DateValue | null;
  /** "14:30"; only with an exact date. */
  time: string | null;
  /** When a birth was registered. */
  registered: DateValue | null;
  /** One event for a civil and a church marriage. */
  bothRites: boolean;
  sortDay: number | null;
  place: string;
  description: string;
  relation: TimelineRelation;
  /** Whose event; for a couple's event the other partner (nobody on the couple's timeline). */
  person: PersonBrief | null;
}

/** The timeline of a person or a couple (`Timeline` on the Rust side). */
export interface Timeline {
  /** Whose ages are shown: the person, or the partners of the couple. */
  subjects: { person: PersonBrief; bornOn: number | null; diedOn: number | null }[];
  /** The person's couples (none on a couple's timeline). */
  couples: { id: number; partner: PersonBrief | null }[];
  /** By date, the undated ones last. */
  events: TimelineEvent[];
}

/** Most generations a chart shows (`MAX_GENERATIONS` on the Rust side). */
export const MAX_GENERATIONS = 10;

/** The relative to add: someone already in the tree, or a new person. */
export type RelativeRef = { existing: number } | { new: PersonData };

export interface NewRelative {
  kind: RelativeKind;
  person: RelativeRef;
  /** For a child: the couple it belongs to (needed when there are several). */
  familyId: number | null;
  /** For a parent or a child: how they are related. */
  relation: ChildRelation;
}

export const familiesApi = {
  get: (id: number) => invoke<Family>("get_family", { id }),
  update: (id: number, family: FamilyData) => invoke<HistoryState>("update_family", { id, family }),
  delete: (id: number) => invoke<HistoryState>("delete_family", { id }),
  ofPerson: (personId: number) => invoke<PersonFamily>("person_family", { personId }),
  /** Returns the relative's id. */
  ancestors: (personId: number, generations: number) =>
    invoke<AncestorNode>("ancestors", { personId, generations }),
  descendants: (personId: number, generations: number) =>
    invoke<DescendantNode>("descendants", { personId, generations }),
  wholeTree: (personId: number) => invoke<WholeTree>("whole_tree", { personId }),
  timeline: (personId: number) => invoke<Timeline>("timeline", { personId }),
  familyTimeline: (familyId: number) => invoke<Timeline>("family_timeline", { familyId }),
  addRelative: (personId: number, relative: NewRelative) =>
    invoke<Edited<number>>("add_relative", { personId, relative }),
};
