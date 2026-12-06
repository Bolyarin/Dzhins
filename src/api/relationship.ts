import { invoke } from "@tauri-apps/api/core";
import type { FamilyKind, PersonBrief } from "./families";

/** One step of a path: the next person is a parent, a child, a sibling or a partner. */
export type StepKind = "parent" | "child" | "sibling" | "partner";

export interface RelationStep {
  kind: StepKind;
  /** A sibling with one parent in common only (both have two known parents). */
  half: boolean;
  /** For a sibling: the parents they have in common. */
  via: PersonBrief[];
  /** For a partner: the kind of the couple. */
  couple: FamilyKind | null;
}

/** From the first person to the second: `people` has one more entry than `steps`. */
export interface RelationPath {
  people: PersonBrief[];
  steps: RelationStep[];
}

/** How two people are connected (spec 7.3). */
export interface Relationship {
  /** Through the closest common ancestor. */
  blood: RelationPath | null;
  /** The shortest path with couples in it, if there is no blood relation or it is closer. */
  marriage: RelationPath | null;
}

export const relationshipApi = {
  get: (a: number, b: number) => invoke<Relationship>("relationship", { a, b }),
};
