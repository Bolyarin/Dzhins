import { invoke } from "@tauri-apps/api/core";

/** A row of the start screen (see `TreeListItem` in `src-tauri/src/library.rs`). */
export interface TreeListItem {
  path: string;
  name: string;
  folder: string;
  /** Milliseconds since the Unix epoch, or null if never opened. */
  lastOpened: number | null;
  /** False when the file was moved or deleted outside the app. */
  exists: boolean;
  isOpen: boolean;
}

/** The tree that is open right now (see `OpenTreeInfo` in `src-tauri/src/library.rs`). */
export interface OpenTree {
  path: string;
  name: string;
  folder: string;
  schemaVersion: number;
}

/** Calls into the Rust side (`src-tauri/src/commands.rs`). */
export const treesApi = {
  list: () => invoke<TreeListItem[]>("list_trees"),
  current: () => invoke<OpenTree | null>("current_tree"),
  defaultFolder: () => invoke<string>("default_tree_folder"),
  create: (folder: string, name: string) => invoke<OpenTree>("create_tree", { folder, name }),
  open: (path: string) => invoke<OpenTree>("open_tree", { path }),
  close: () => invoke<void>("close_tree"),
  rename: (path: string, newName: string) => invoke<string>("rename_tree", { path, newName }),
  duplicate: (path: string, newName: string) => invoke<string>("duplicate_tree", { path, newName }),
  trash: (path: string) => invoke<void>("trash_tree", { path }),
  forget: (path: string) => invoke<void>("forget_tree", { path }),
  reveal: (path: string) => invoke<void>("reveal_tree", { path }),
};
