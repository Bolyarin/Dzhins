import { createContext, useContext } from "react";
import type { HistoryState } from "../../api/history";
import type { OpenTree } from "../../api/trees";

export interface TreeContextValue {
  /** The open tree, or null when none is open. */
  tree: OpenTree | null;
  /** False until the app has asked the Rust side whether a tree is already open. */
  ready: boolean;
  setTree: (tree: OpenTree | null) => void;
  /** What undo and redo offer for the open tree. */
  history: HistoryState;
  /** Grows with every change to the tree (edit, undo, redo); views reload when it does. */
  revision: number;
  /** Call after a command changed the tree, with the history state it returned. */
  changed: (history: HistoryState) => void;
}

export const TreeContext = createContext<TreeContextValue | null>(null);

export function useOpenTree(): TreeContextValue {
  const value = useContext(TreeContext);
  if (!value) throw new Error("useOpenTree must be used inside <TreeProvider>");
  return value;
}
