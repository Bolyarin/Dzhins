import { useEffect, useState } from "react";
import { relationsApi, type Label } from "../../api/relations";
import { compareText } from "../../lib/collation";
import { useOpenTree } from "../trees/treeContext";

/** The labels of the open tree by name (spec 5.12); reloaded after every change. */
export function useLabels(): Label[] | null {
  const { tree, revision } = useOpenTree();
  const path = tree?.path;
  const [labels, setLabels] = useState<Label[] | null>(null);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    relationsApi
      .labels()
      .then((list) => {
        if (!cancelled) setLabels([...list].sort((a, b) => compareText(a.name, b.name)));
      })
      // Without the list no labels are shown; the rest of the page still works.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  return labels;
}
