import { useEffect, useMemo, useState } from "react";
import { clansApi, type Clan, type Clans } from "../../api/clans";
import type { PersonBrief } from "../../api/families";
import { compareText } from "../../lib/collation";
import { useOpenTree } from "../trees/treeContext";

/** A clan of a person and whom it comes from; `founder` is null when given by hand. */
export interface PersonClan {
  clan: Clan;
  founder: PersonBrief | null;
}

export interface ClanIndex {
  /** By name. */
  clans: Clan[];
  /** The clans of a person: the inherited ones first, then those given by hand, each by name. */
  of: (personId: number) => readonly PersonClan[];
  /** How many people have a clan. */
  count: (clanId: number) => number;
}

const NONE: readonly PersonClan[] = [];

export function clanIndex(data: Clans): ClanIndex {
  const clans = [...data.clans].sort((a, b) => compareText(a.name, b.name));
  const people = new Map<number, PersonClan[]>();
  const counts = new Map<number, number>();
  for (const [id, held] of Object.entries(data.people)) {
    const founderOf = new Map(held.map(({ clanId, founder }) => [clanId, founder]));
    // In the order of `clans`, so by name.
    const all = clans
      .filter((clan) => founderOf.has(clan.id))
      .map((clan) => {
        const founder = founderOf.get(clan.id) ?? null;
        return { clan, founder: founder === null ? null : (data.founders[founder] ?? null) };
      });
    people.set(Number(id), [
      ...all.filter((item) => item.founder !== null),
      ...all.filter((item) => item.founder === null),
    ]);
    for (const { clan } of all) counts.set(clan.id, (counts.get(clan.id) ?? 0) + 1);
  }
  return {
    clans,
    of: (personId) => people.get(personId) ?? NONE,
    count: (clanId) => counts.get(clanId) ?? 0,
  };
}

export interface ClansState {
  /** Null while loading, and when loading failed. */
  index: ClanIndex | null;
  error: unknown;
}

/**
 * The clans of the open tree and who has them (spec 5.13); reloaded after every change.
 * For a page: the parts of it get the result as a prop.
 */
export function useClans(): ClansState {
  const { tree, revision } = useOpenTree();
  const path = tree?.path;
  const [data, setData] = useState<Clans | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    clansApi
      .all()
      .then((loaded) => {
        if (cancelled) return;
        setData(loaded);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setData(null);
        setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  return useMemo(() => ({ index: data && clanIndex(data), error }), [data, error]);
}
