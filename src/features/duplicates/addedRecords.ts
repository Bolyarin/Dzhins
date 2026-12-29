import type { DuplicateKind, DuplicatePair } from "../../api/duplicates";
import type { AddTreeResult } from "../../api/trees";

/** What "/duplicates" is opened with after a tree was added into the open one (spec 8.3). */
export interface AddedRecords {
  /** The path of the tree they were added into. */
  tree: string;
  /** The last records from before the add. */
  last: AddTreeResult["last"];
}

/** The records added just before the page was opened, if they are in this tree. */
export function addedRecords(state: unknown, tree: string | undefined): AddedRecords | null {
  const added = (state as { added?: AddedRecords } | null)?.added;
  return added && added.tree === tree ? added : null;
}

/** Whether one record was there before the add and the other came with it. */
export function isBetween(added: AddedRecords, kind: DuplicateKind, pair: DuplicatePair): boolean {
  return pair.first <= added.last[kind] && added.last[kind] < pair.second;
}
