import type { Task } from "../../api/tasks";
import type { DateValue } from "../../lib/dates";
import { searchKey } from "../../lib/search";
import type { PeopleIndex } from "../people/usePeopleIndex";
import type { SourceIndex } from "../sources/useSourceIndex";

export const TASK_STATUSES = ["open", "done", "all"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** What the list is narrowed to: the tasks of one person or one source. */
export type TaskFilter = { person: number } | { source: number } | null;

export function isOfFilter(task: Task, filter: TaskFilter): boolean {
  if (!filter) return true;
  return "person" in filter
    ? task.people.includes(filter.person)
    : task.sources.includes(filter.source);
}

export function hasStatus(task: Task, status: TaskStatus): boolean {
  return status === "all" || (status === "done") === (task.doneAt !== null);
}

/** Open tasks first, the newest first; then the done ones, the last done first. */
export function sortTasks(tasks: readonly Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    if ((a.doneAt === null) !== (b.doneAt === null)) return a.doneAt === null ? -1 : 1;
    const time = (task: Task) => task.doneAt ?? task.createdAt;
    return time(b) - time(a) || b.id - a.id;
  });
}

/** The text a task is found by: title, description, its people's names and sources. */
export function taskSearchKey(
  task: Task,
  people: PeopleIndex | null,
  sources: SourceIndex | null,
): string {
  return [
    searchKey(`${task.title} ${task.description}`),
    ...task.people.map((id) => people?.byId.get(id)?.searchKey ?? ""),
    ...task.sources.map((id) => sources?.byId.get(id)?.searchKey ?? ""),
  ].join(" ");
}

/** A moment (ms) as a day, for the date format of the settings. */
export function dayOf(time: number): DateValue {
  const date = new Date(time);
  return {
    kind: "plain",
    start: { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() },
  };
}
