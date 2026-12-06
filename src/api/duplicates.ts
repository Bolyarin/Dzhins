import { invoke } from "@tauri-apps/api/core";
import type { HistoryState } from "./history";

/** What kind of records a pair of duplicates is (spec 7.2). */
export const DUPLICATE_KINDS = ["person", "place", "source"] as const;
export type DuplicateKind = (typeof DUPLICATE_KINDS)[number];

/** Two records that may be the same; `first` < `second`. */
export interface DuplicatePair {
  first: number;
  second: number;
}

/** Whose value stays: the record that stays ("keep", the first) or the other one. */
export type MergeSide = "keep" | "other";
export type MergeBoth = MergeSide | "both";

export interface PersonMerge {
  name: MergeSide;
  sex: MergeSide;
  living: MergeSide;
  photo: MergeSide;
  note: MergeBoth;
  birth: MergeBoth;
  death: MergeBoth;
}

export interface PlaceMerge {
  name: MergeSide;
  kind: MergeSide;
  parent: MergeSide;
  coordinates: MergeSide;
  note: MergeBoth;
}

export interface SourceMerge {
  title: MergeSide;
  author: MergeSide;
  publication: MergeSide;
  repository: MergeSide;
  note: MergeBoth;
}

export const duplicatesApi = {
  list: (kind: DuplicateKind) => invoke<DuplicatePair[]>("duplicates", { kind }),
  markNotDuplicates: (kind: DuplicateKind, first: number, second: number) =>
    invoke<HistoryState>("mark_not_duplicates", { kind, first, second }),
  mergePeople: (keep: number, other: number, choice: PersonMerge) =>
    invoke<HistoryState>("merge_people", { keep, other, choice }),
  mergePlaces: (keep: number, other: number, choice: PlaceMerge) =>
    invoke<HistoryState>("merge_places", { keep, other, choice }),
  mergeSources: (keep: number, other: number, choice: SourceMerge) =>
    invoke<HistoryState>("merge_sources", { keep, other, choice }),
};
