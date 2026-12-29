import { invoke } from "@tauri-apps/api/core";

/** What a step of the history did (see `Action` in `src-tauri/src/tree/history.rs`). */
export type HistoryAction =
  | "addPerson"
  | "editPerson"
  | "deletePerson"
  | "addFather"
  | "addMother"
  | "addPartner"
  | "addChild"
  | "addSibling"
  | "editFamily"
  | "deleteFamily"
  | "addSource"
  | "editSource"
  | "deleteSource"
  | "addRepository"
  | "editRepository"
  | "deleteRepository"
  | "addPlace"
  | "editPlace"
  | "deletePlace"
  | "addMedia"
  | "addMediaFiles"
  | "editMedia"
  | "deleteMedia"
  | "linkMedia"
  | "unlinkMedia"
  | "editPhoto"
  | "setMainPerson"
  | "editTreeNote"
  | "addAssociation"
  | "editAssociation"
  | "deleteAssociation"
  | "addLabel"
  | "editLabel"
  | "deleteLabel"
  | "editLabels"
  | "addClan"
  | "editClan"
  | "deleteClan"
  | "editClans"
  | "dismissIssue"
  | "restoreIssue"
  | "mergePeople"
  | "mergePlaces"
  | "mergeSources"
  | "notDuplicates"
  | "addTask"
  | "editTask"
  | "deleteTask"
  | "completeTask"
  | "reopenTask"
  | "addTree"
  | "addSamplePeople";

export interface ChangeLabel {
  action: HistoryAction;
  /** Usually the name of the person or the place; may be empty. */
  subject: string;
}

/** What the undo and redo buttons offer right now. */
export interface HistoryState {
  undo: ChangeLabel | null;
  redo: ChangeLabel | null;
}

export const EMPTY_HISTORY: HistoryState = { undo: null, redo: null };

export const historyApi = {
  state: () => invoke<HistoryState>("history_state"),
  undo: () => invoke<HistoryState>("undo"),
  redo: () => invoke<HistoryState>("redo"),
};
