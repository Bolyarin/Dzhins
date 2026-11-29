import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { peopleApi, type PersonSummary } from "../../api/people";
import { compareText } from "../../lib/collation";
import { searchKey } from "../../lib/search";
import { lifespan } from "../families/relatives";
import { useOpenTree } from "../trees/treeContext";
import { allNameParts, formatName, useNameFormat } from "./names";

/** A person as the person pickers offer them: "Иван Петров (1890–1950)". */
export interface PersonOption {
  person: PersonSummary;
  /** The name in the chosen format, or "(без име)". */
  name: string;
  /** "1890–1950", "р. 1890", … or "". */
  years: string;
  searchKey: string;
}

export interface PeopleIndex {
  /** By name. */
  options: PersonOption[];
  byId: ReadonlyMap<number, PersonOption>;
}

/**
 * Everybody in the open tree, for picking a person; reloaded after every change.
 * With `enabled` false nothing is loaded (e.g. while the quick search is closed).
 */
export function usePeopleIndex(enabled = true): PeopleIndex | null {
  const { t } = useTranslation();
  const { tree, revision } = useOpenTree();
  const nameFormat = useNameFormat();
  const path = tree?.path;
  const [people, setPeople] = useState<PersonSummary[] | null>(null);

  useEffect(() => {
    if (!path || !enabled) return;
    let cancelled = false;
    peopleApi
      .list()
      .then((list) => {
        if (!cancelled) setPeople(list);
      })
      // Without the list the pickers stay empty; the rest of the form still works.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [path, revision, enabled]);

  return useMemo(() => {
    if (!people) return null;
    const options = people.map((person) => ({
      person,
      name: formatName(person.name, nameFormat) || t("people.unnamed"),
      years: lifespan(person.birth?.date, person.death?.date, t),
      searchKey: searchKey([person.name, ...person.otherNames].map(allNameParts).join(" ")),
    }));
    options.sort((a, b) => compareText(a.name, b.name));
    return { options, byId: new Map(options.map((option) => [option.person.id, option])) };
  }, [people, nameFormat, t]);
}
