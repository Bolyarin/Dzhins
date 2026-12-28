import { invoke } from "@tauri-apps/api/core";
import type { DateValue } from "../lib/dates";
import type { PersonBrief } from "./families";
import type { HistoryState } from "./history";
import type { EventKind } from "./people";

/** What a finding of the data checks is (spec 7.1), in the order of the list. */
export const ISSUE_KINDS = [
  "deathBeforeBirth",
  "eventBeforeBirth",
  "registeredBeforeBirth",
  "eventAfterDeath",
  "tooOld",
  "livingTooOld",
  "parentBornAfterChild",
  "parentTooYoung",
  "motherTooOld",
  "fatherTooOld",
  "bornAfterMotherDeath",
  "bornAfterFatherDeath",
  "coupleEventBeforeBirth",
  "coupleEventAfterDeath",
  "marriedTooYoung",
  "futureEvent",
  "ownAncestor",
] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

/** The thresholds of the checks, in years. */
export interface CheckSettings {
  maxAge: number;
  minParentAge: number;
  maxMotherAge: number;
  maxFatherAge: number;
  minMarriageAge: number;
}

export const DEFAULT_CHECK_SETTINGS: CheckSettings = {
  maxAge: 120,
  minParentAge: 13,
  maxMotherAge: 55,
  maxFatherAge: 80,
  minMarriageAge: 14,
};

export interface IssueEvent {
  id: number;
  kind: EventKind;
  customKind: string;
  /** One event for a civil and a church marriage. */
  bothRites: boolean;
  date: DateValue;
}

export interface Issue {
  /** What "not an error" remembers. */
  key: string;
  kind: IssueKind;
  person: PersonBrief;
  /** The child, the parent or the partner it is about. */
  other: PersonBrief | null;
  event: IssueEvent | null;
  /** The date the event is compared with: a birth, a death or when it was registered. */
  compared: DateValue | null;
  years: number | null;
  dismissed: boolean;
}

export const checksApi = {
  check: (settings: CheckSettings) => invoke<Issue[]>("check_tree", { settings }),
  dismiss: (key: string) => invoke<HistoryState>("dismiss_issue", { key }),
  restore: (key: string) => invoke<HistoryState>("restore_issue", { key }),
};
