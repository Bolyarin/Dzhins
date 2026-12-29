import { invoke } from "@tauri-apps/api/core";
import type { AppError } from "./errors";
import type { ImportOptions, ImportReport } from "./gedcom";
import type { HistoryState } from "./history";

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

/** Backup settings (see `src-tauri/src/backup.rs`, spec 4.3). */
export interface BackupSettings {
  /** How many automatic copies of each tree to keep (1–100). */
  keep: number;
  secondFolder: string | null;
}

export const MAX_BACKUPS_KEPT = 100;

/** A backup in the list of a tree's backups. */
export interface BackupInfo {
  path: string;
  fileName: string;
  /** Milliseconds since the Unix epoch. */
  modified: number;
  size: number;
  /** Made before an upgrade of the file format. */
  beforeUpgrade: boolean;
  /** Made before the first merge of duplicates in a session (spec 7.2). */
  beforeMerge: boolean;
  /** Made before another tree was added into this one (spec 8.3). */
  beforeAdd: boolean;
  inSecondFolder: boolean;
}

/** Where a restored copy goes and the tree's name, read from the backup. */
export interface RestoreSuggestion {
  folder: string;
  treeName: string;
}

/** What came with a tree added into the open one (spec 8.3). */
export interface AddTreeResult {
  history: HistoryState;
  /** How many people were added. */
  people: number;
  /** The highest ids from before the add; what was added has higher ones. */
  last: { person: number; place: number; source: number };
  /** For a GEDCOM file. */
  report: ImportReport | null;
}

/** Calls into the Rust side (`src-tauri/src/commands.rs`). */
export const treesApi = {
  list: () => invoke<TreeListItem[]>("list_trees"),
  current: () => invoke<OpenTree | null>("current_tree"),
  defaultFolder: () => invoke<string>("default_tree_folder"),
  create: (folder: string, name: string) => invoke<OpenTree>("create_tree", { folder, name }),
  open: (path: string) => invoke<OpenTree>("open_tree", { path }),
  close: () => invoke<void>("close_tree"),
  backupSettings: () => invoke<BackupSettings>("backup_settings"),
  setBackupSettings: (settings: BackupSettings) =>
    invoke<BackupSettings>("set_backup_settings", { settings }),
  listBackups: (path: string) => invoke<BackupInfo[]>("list_backups", { path }),
  restoreSuggestion: (path: string) => invoke<RestoreSuggestion>("restore_suggestion", { path }),
  restore: (backup: string, folder: string, name: string) =>
    invoke<OpenTree>("restore_backup", { backup, folder, name }),
  /** The last backup that failed, once. */
  takeBackupWarning: () => invoke<AppError | null>("take_backup_warning"),
  rename: (path: string, newName: string) => invoke<string>("rename_tree", { path, newName }),
  duplicate: (path: string, newName: string) => invoke<string>("duplicate_tree", { path, newName }),
  /** Saves some people of the open tree as a new tree; gives its path (spec 4.4). */
  savePeople: (people: number[], folder: string, name: string) =>
    invoke<string>("save_people_as_tree", { people, folder, name }),
  /** Adds a `.dzhins`, or a GEDCOM file with `options`, into the open tree (spec 8.3). */
  addTree: (tree: string, path: string, options: ImportOptions | null) =>
    invoke<AddTreeResult>("add_tree", { tree, path, options }),
  trash: (path: string) => invoke<void>("trash_tree", { path }),
  forget: (path: string) => invoke<void>("forget_tree", { path }),
  reveal: (path: string) => invoke<void>("reveal_tree", { path }),
  /** The note for the whole open tree, which is also its description (HTML, spec 5.11). */
  note: () => invoke<string>("tree_note"),
  setNote: (note: string) => invoke<HistoryState>("set_tree_note", { note }),
  /** The `.dzhins` the app was started with (a double click on the file), once. */
  takeLaunchFile: () => invoke<string | null>("take_launch_file"),
};

/** The event the Rust side sends when a `.dzhins` is opened while the app runs. */
export const OPEN_TREE_FILE_EVENT = "open-tree-file";
