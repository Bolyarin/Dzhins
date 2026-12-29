import { notifications } from "@mantine/notifications";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import { EMPTY_HISTORY, historyApi, type HistoryState } from "../../api/history";
import { treesApi, type OpenTree } from "../../api/trees";
import { TreeContext } from "./treeContext";

/** Holds the open tree and its undo/redo state for the whole UI. */
export function TreeProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [tree, setTreeState] = useState<OpenTree | null>(null);
  const [ready, setReady] = useState(false);
  const [history, setHistory] = useState<HistoryState>(EMPTY_HISTORY);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    // The Rust side keeps the tree open across UI reloads (e.g. during development).
    let cancelled = false;
    treesApi
      .current()
      .then((current) => {
        if (!cancelled) setTreeState(current);
      })
      .catch((error: unknown) => console.warn("Could not read the open tree", error))
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const path = tree?.path;
  useEffect(() => {
    // A freshly opened tree has an empty history, but after a UI reload, or when the
    // open tree is "opened" again from the start screen, it may not.
    if (!path) return;
    let cancelled = false;
    historyApi
      .state()
      .then((state) => {
        if (!cancelled) setHistory(state);
      })
      .catch((error: unknown) => console.warn("Could not read the undo history", error));
    return () => {
      cancelled = true;
    };
  }, [path]);

  const setTree = useCallback(
    (next: OpenTree | null) => {
      setTreeState(next);
      setHistory(EMPTY_HISTORY);
      // Closing a tree (also by opening another) backs it up; say if that failed.
      treesApi
        .takeBackupWarning()
        .then((warning) => {
          if (warning) {
            notifications.show({
              color: "red",
              title: t("backups.failed"),
              message:
                warning.code === "backupFolder" ? errorMessage(t, warning) : warning.message,
              autoClose: false,
            });
          }
        })
        .catch(() => {});
    },
    [t],
  );

  const changed = useCallback((state: HistoryState) => {
    setHistory(state);
    setRevision((current) => current + 1);
  }, []);

  const value = useMemo(
    () => ({
      tree,
      ready,
      setTree,
      history: tree ? history : EMPTY_HISTORY,
      revision,
      changed,
    }),
    [tree, ready, setTree, history, revision, changed],
  );
  return <TreeContext.Provider value={value}>{children}</TreeContext.Provider>;
}
