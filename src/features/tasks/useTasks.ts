import { useEffect, useState } from "react";
import { tasksApi, type Task } from "../../api/tasks";
import { useOpenTree } from "../trees/treeContext";

/** The research tasks of the open tree, reloaded after every change. */
export function useTasks(): { tasks: Task[] | null; error: unknown } {
  const { tree, revision } = useOpenTree();
  const path = tree?.path;
  const [state, setState] = useState<{ tasks: Task[] | null; error: unknown }>({
    tasks: null,
    error: null,
  });

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    tasksApi
      .list()
      .then((tasks) => {
        if (!cancelled) setState({ tasks, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState((old) => ({ ...old, error }));
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  return state;
}
