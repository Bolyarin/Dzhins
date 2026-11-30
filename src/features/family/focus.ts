import { useEffect, useState } from "react";
import { peopleApi } from "../../api/people";
import { usePeopleIndex, type PeopleIndex } from "../people/usePeopleIndex";
import { useOpenTree } from "../trees/treeContext";

/** The person last put in the centre of a view, per tree, for this session. */
const FOCUS_KEY = "dzhins.familyFocus:";

function rememberedFocus(path: string): number | null {
  try {
    const value = Number(sessionStorage.getItem(FOCUS_KEY + path));
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Remembers (or forgets, with null) the person in the centre of the views. */
export function rememberFocus(path: string, id: number | null): void {
  try {
    if (id === null) sessionStorage.removeItem(FOCUS_KEY + path);
    else sessionStorage.setItem(FOCUS_KEY + path, String(id));
  } catch {
    // Without storage the views start from the main person.
  }
}

export interface ViewFocus {
  /** False while it is not known yet whom to show. */
  ready: boolean;
  /** The person in the centre; null in an empty tree. */
  focus: number | null;
  mainPerson: number | null;
  people: PeopleIndex | null;
}

/**
 * Whom the family view and the charts show (spec 6.10, 6.11): the person from the
 * address, else the last one in the centre in this session (shared by the views), else
 * the main person, else the first person by name.
 */
export function useViewFocus(id: string | undefined): ViewFocus {
  const { tree, revision } = useOpenTree();
  const people = usePeopleIndex();
  const path = tree?.path;
  const [main, setMain] = useState<{ path: string; id: number | null } | null>(null);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    peopleApi
      .mainPerson()
      .then((mainPerson) => {
        if (!cancelled) setMain({ path, id: mainPerson });
      })
      .catch(() => {
        if (!cancelled) setMain({ path, id: null });
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  const mainPerson = main && main.path === path ? main.id : undefined;
  const fromUrl = id !== undefined && Number.isInteger(Number(id)) ? Number(id) : null;
  if (fromUrl !== null) {
    return { ready: true, focus: fromUrl, mainPerson: mainPerson ?? null, people };
  }
  if (!path || mainPerson === undefined || !people) {
    return { ready: false, focus: null, mainPerson: null, people };
  }
  const exists = (personId: number | null): personId is number =>
    personId !== null && people.byId.has(personId);
  const remembered = rememberedFocus(path);
  const focus = exists(remembered)
    ? remembered
    : exists(mainPerson)
      ? mainPerson
      : (people.options[0]?.person.id ?? null);
  return { ready: true, focus, mainPerson, people };
}
