import { useCallback, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { peopleApi, type SelectionStep } from "../../api/people";
import { useOpenTree } from "../trees/treeContext";
import { SelectionContext } from "./selectionContext";

interface Selection {
  /** The tree the ids belong to. */
  path: string | undefined;
  people: ReadonlySet<number>;
}

const NOBODY: ReadonlySet<number> = new Set();

/**
 * The selection after the Rust side said who still exists and who comes with the people
 * sent to it. Clicks made meanwhile are kept.
 */
function withAnswer(
  current: Selection,
  path: string | undefined,
  sent: ReadonlySet<number>,
  answer: readonly number[],
): Selection {
  if (current.path !== path) return current;
  const alive = new Set(answer);
  const people = new Set(current.people);
  for (const id of sent) if (!alive.has(id)) people.delete(id);
  for (const id of alive) if (!sent.has(id)) people.add(id);
  return { path, people };
}

/** Holds the chosen people of the open tree, in memory only. */
export function SelectionProvider({ children }: { children: ReactNode }) {
  const { tree, revision } = useOpenTree();
  const path = tree?.path;
  const [selection, setSelection] = useState<Selection>({ path, people: NOBODY });
  // The ids mean other people in another tree.
  if (selection.path !== path) setSelection({ path, people: NOBODY });
  const selected = selection.path === path ? selection.people : NOBODY;

  const change = useCallback((edit: (people: Set<number>) => void) => {
    setSelection((current) => {
      const people = new Set(current.people);
      edit(people);
      return { ...current, people };
    });
  }, []);

  const toggle = useCallback(
    (personId: number) =>
      change((people) => {
        if (!people.delete(personId)) people.add(personId);
      }),
    [change],
  );
  const add = useCallback(
    (ids: readonly number[]) => change((people) => ids.forEach((id) => people.add(id))),
    [change],
  );
  const remove = useCallback(
    (ids: readonly number[]) => change((people) => ids.forEach((id) => people.delete(id))),
    [change],
  );
  const clear = useCallback(() => change((people) => people.clear()), [change]);

  const extend = useCallback(
    async (step: SelectionStep) => {
      const answer = await peopleApi.extendSelection([...selected], step);
      setSelection((current) => withAnswer(current, path, selected, answer));
    },
    [path, selected],
  );

  // A person deleted in the meantime is not chosen any more.
  const chosenNow = useEffectEvent(() => selected);
  useEffect(() => {
    const sent = chosenNow();
    if (sent.size === 0) return;
    peopleApi
      .extendSelection([...sent], null)
      .then((answer) => setSelection((current) => withAnswer(current, path, sent, answer)))
      .catch((error: unknown) => console.warn("Could not check the chosen people", error));
  }, [path, revision]);

  const value = useMemo(
    () => ({ selected, toggle, add, remove, clear, extend }),
    [selected, toggle, add, remove, clear, extend],
  );
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}
