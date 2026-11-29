import { useEffect, useMemo, useState } from "react";
import { sourcesApi, type SourceSummary } from "../../api/sources";
import { compareText } from "../../lib/collation";
import { matchesKeys, queryKeys, searchKey } from "../../lib/search";
import { useOpenTree } from "../trees/treeContext";

export interface SourceItem {
  source: SourceSummary;
  searchKey: string;
}

/** All sources of the tree, by title. */
export interface SourceIndex {
  items: SourceItem[];
  byId: ReadonlyMap<number, SourceItem>;
}

export function buildSourceIndex(sources: readonly SourceSummary[]): SourceIndex {
  const items = sources.map((source) => ({
    source,
    searchKey: searchKey(`${source.title} ${source.author} ${source.publication}`),
  }));
  items.sort((a, b) => compareText(a.source.title, b.source.title));
  return { items, byId: new Map(items.map((item) => [item.source.id, item])) };
}

/** Sources whose title, author or description contain every word of the query. */
export function findSources(index: SourceIndex, query: string): SourceItem[] {
  const keys = queryKeys(query);
  return keys.length
    ? index.items.filter((item) => matchesKeys(item.searchKey, keys))
    : index.items;
}

/** The sources of the open tree, reloaded after every change. */
export function useSourceIndex(): { index: SourceIndex | null; error: unknown } {
  const { tree, revision } = useOpenTree();
  const path = tree?.path;
  const [state, setState] = useState<{ sources: SourceSummary[] | null; error: unknown }>({
    sources: null,
    error: null,
  });

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    sourcesApi
      .list()
      .then((sources) => {
        if (!cancelled) setState({ sources, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState((current) => ({ ...current, error }));
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  const index = useMemo(() => state.sources && buildSourceIndex(state.sources), [state.sources]);
  return { index, error: state.error };
}
