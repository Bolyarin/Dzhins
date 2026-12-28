import { invoke } from "@tauri-apps/api/core";
import type { DateValue } from "../lib/dates";
import type { PersonBrief } from "./families";
import type { HistoryState } from "./history";
import type { Edited, EventKind } from "./people";

/** What the associate is to the person (spec 5.7; `AssociationRole` on the Rust side). */
export const ASSOCIATION_ROLES = [
  "godparent",
  "kum",
  "witness",
  "guardian",
  "friend",
  "other",
] as const;
export type AssociationRole = (typeof ASSOCIATION_ROLES)[number];

/** Another relation as the form sends it: the associate is the person's `role`. */
export interface AssociationData {
  personId: number;
  associateId: number;
  role: AssociationRole;
  /** The user's own role, for "other". */
  customRole: string;
  /** An event of the person or of one of their couples. */
  eventId: number | null;
}

export interface Association extends AssociationData {
  id: number;
  person: PersonBrief;
  associate: PersonBrief;
  event: {
    id: number;
    kind: EventKind;
    customKind: string;
    bothRites: boolean;
    date: DateValue | null;
  } | null;
}

/** The colours of labels (Mantine colour names; `LABEL_COLORS` on the Rust side). */
export const LABEL_COLORS = [
  "red",
  "pink",
  "grape",
  "violet",
  "indigo",
  "blue",
  "cyan",
  "teal",
  "green",
  "lime",
  "yellow",
  "orange",
] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

/** Longest label name (`MAX_LABEL_CHARS` on the Rust side). */
export const MAX_LABEL_CHARS = 50;

export interface LabelData {
  name: string;
  color: LabelColor;
}

export interface Label extends LabelData {
  id: number;
  /** How many people have it. */
  count: number;
}

export const relationsApi = {
  associations: (personId: number) => invoke<Association[]>("associations", { personId }),
  addAssociation: (association: AssociationData) =>
    invoke<Edited<number>>("add_association", { association }),
  updateAssociation: (id: number, association: AssociationData) =>
    invoke<HistoryState>("update_association", { id, association }),
  deleteAssociation: (id: number) => invoke<HistoryState>("delete_association", { id }),
  labels: () => invoke<Label[]>("list_labels"),
  createLabel: (label: LabelData) => invoke<Edited<number>>("create_label", { label }),
  updateLabel: (id: number, label: LabelData) =>
    invoke<HistoryState>("update_label", { id, label }),
  deleteLabel: (id: number) => invoke<HistoryState>("delete_label", { id }),
  setPersonLabels: (personId: number, labels: number[]) =>
    invoke<HistoryState>("set_person_labels", { personId, labels }),
};
