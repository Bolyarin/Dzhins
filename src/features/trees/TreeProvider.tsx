import { useEffect, useMemo, useState, type ReactNode } from "react";
import { treesApi, type OpenTree } from "../../api/trees";
import { TreeContext } from "./treeContext";

/** Holds the open tree for the whole UI. */
export function TreeProvider({ children }: { children: ReactNode }) {
  const [tree, setTree] = useState<OpenTree | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // The Rust side keeps the tree open across UI reloads (e.g. during development).
    let cancelled = false;
    treesApi
      .current()
      .then((current) => {
        if (!cancelled) setTree(current);
      })
      .catch((error: unknown) => console.warn("Could not read the open tree", error))
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo(() => ({ tree, ready, setTree }), [tree, ready]);
  return <TreeContext.Provider value={value}>{children}</TreeContext.Provider>;
}
