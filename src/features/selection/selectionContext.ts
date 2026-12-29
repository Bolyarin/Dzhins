import { createContext, useContext } from "react";
import type { SelectionStep } from "../../api/people";

/** The people chosen for a new tree or an export (spec 4.4), in every view the same. */
export interface SelectionValue {
  selected: ReadonlySet<number>;
  /** Adds a person, or takes them out. */
  toggle: (personId: number) => void;
  add: (people: readonly number[]) => void;
  remove: (people: readonly number[]) => void;
  clear: () => void;
  /** Adds the ancestors, descendants or partners of everyone chosen. */
  extend: (step: SelectionStep) => Promise<void>;
}

export const SelectionContext = createContext<SelectionValue | null>(null);

export function useSelection(): SelectionValue {
  const value = useContext(SelectionContext);
  if (!value) throw new Error("useSelection must be used inside <SelectionProvider>");
  return value;
}
