import { invoke } from "@tauri-apps/api/core";
import type { HistoryState } from "./history";
import type { Edited } from "./people";

/** Longest title and description (`MAX_TASK_*_CHARS` on the Rust side). */
export const MAX_TASK_TITLE_CHARS = 200;
export const MAX_TASK_DESCRIPTION_CHARS = 5000;

/** A research task as the form sends it (spec 7.6). */
export interface TaskData {
  title: string;
  description: string;
  /** The people and sources it is about, by id. */
  people: number[];
  sources: number[];
}

export interface Task extends TaskData {
  id: number;
  /** When it was added, and when it was marked done (null while open), in ms. */
  createdAt: number;
  doneAt: number | null;
}

export const tasksApi = {
  list: () => invoke<Task[]>("list_tasks"),
  create: (task: TaskData) => invoke<Edited<number>>("create_task", { task }),
  update: (id: number, task: TaskData) => invoke<HistoryState>("update_task", { id, task }),
  setDone: (id: number, done: boolean) => invoke<HistoryState>("set_task_done", { id, done }),
  delete: (id: number) => invoke<HistoryState>("delete_task", { id }),
};
