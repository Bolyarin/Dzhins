import { invoke } from "@tauri-apps/api/core";
import type { DateValue } from "../lib/dates";
import type { ChildRelation, FamilyKind, PersonBrief, SiblingBrief } from "./families";
import type { EventKind, NameFields, OtherNameKind } from "./people";

export const REPORT_KINDS = ["profile", "family", "ancestors", "descendants"] as const;
/** The PDF reports (spec 7.4). */
export type ReportKind = (typeof REPORT_KINDS)[number];

/** An event with the full title of its place. */
export interface ReportEvent {
  kind: EventKind;
  customKind: string;
  date: DateValue | null;
  /** "14:30"; only with an exact date. */
  time: string | null;
  /** When a birth was registered. */
  registered: DateValue | null;
  /** One event for a civil and a church marriage. */
  bothRites: boolean;
  /** "Баня, Пловдив, България", or "". */
  place: string;
  description: string;
}

/** A person with events: all of them in a profile, else birth, baptism, death and burial. */
export interface ReportPerson {
  person: PersonBrief;
  events: ReportEvent[];
}

export interface ReportName {
  kind: OtherNameKind;
  name: NameFields;
  date: DateValue | null;
}

export interface ReportSource {
  title: string;
  page: string;
}

/** A clan of the person. */
export interface ReportClan {
  name: string;
  /** The description: plain text, "" for none. */
  note: string;
  /** Whom it comes from down the father line; null when given by hand. */
  founder: PersonBrief | null;
}

export interface ProfileCouple {
  family: number;
  kind: FamilyKind;
  partner: PersonBrief | null;
  events: ReportEvent[];
  /** By birth. */
  children: PersonBrief[];
}

export interface ProfileReport {
  person: ReportPerson;
  otherNames: ReportName[];
  /** By id. */
  clans: ReportClan[];
  parents: PersonBrief[];
  /** By birth. */
  siblings: SiblingBrief[];
  /** By date. */
  couples: ProfileCouple[];
  /** A formatted note (HTML; "" for none). */
  note: string;
  /** Each source and page once, in the order first cited. */
  sources: ReportSource[];
}

export interface SheetPartner {
  person: ReportPerson;
  /** The father first. */
  parents: PersonBrief[];
}

export interface SheetChild {
  person: ReportPerson;
  /** How the child is related to each partner of the couple. */
  relations: [ChildRelation, ChildRelation];
  /** The child's partners, by date. */
  partners: PersonBrief[];
}

export interface FamilyReport {
  family: number;
  kind: FamilyKind;
  partners: SheetPartner[];
  events: ReportEvent[];
  /** By birth. */
  children: SheetChild[];
  note: string;
}

export interface AncestorEntry {
  /** 1 for the person; the father of n is 2n and the mother 2n + 1. */
  number: number;
  person: ReportPerson;
}

export interface DescendantCouple {
  family: number;
  partner: ReportPerson | null;
  events: ReportEvent[];
  /** By birth; empty after the last generation. */
  children: DescendantReport[];
}

export interface DescendantReport {
  person: ReportPerson;
  /** By date. */
  couples: DescendantCouple[];
  /** The report stops here, but the person has children. */
  hasMore: boolean;
}

export const reportsApi = {
  profile: (personId: number) => invoke<ProfileReport>("report_profile", { personId }),
  family: (familyId: number) => invoke<FamilyReport>("report_family", { familyId }),
  ancestors: (personId: number, generations: number) =>
    invoke<AncestorEntry[]>("report_ancestors", { personId, generations }),
  descendants: (personId: number, generations: number) =>
    invoke<DescendantReport>("report_descendants", { personId, generations }),
};
