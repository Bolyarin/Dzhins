import { listen } from "@tauri-apps/api/event";
import { notifications } from "@mantine/notifications";
import { useEffect, useEffectEvent, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { errorMessage } from "../../api/errors";
import { OPEN_TREE_FILE_EVENT, treesApi } from "../../api/trees";
import { useOpenTree } from "./treeContext";

/**
 * Opens a `.dzhins` the app was started with, or one opened with a double click while it
 * runs (spec 4.1), as if it was opened from the start screen.
 */
export function useTreeFileOpening() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { ready, setTree } = useOpenTree();
  const taken = useRef(false);

  const openFile = useEffectEvent(async (path: string) => {
    try {
      setTree(await treesApi.open(path));
      void navigate("/family");
    } catch (failure) {
      notifications.show({
        color: "red",
        title: path,
        message: errorMessage(t, failure),
        autoClose: false,
      });
    }
  });

  useEffect(() => {
    // Once the app knows whether a tree is open already (after a reload it may be).
    if (!ready || taken.current) return;
    taken.current = true;
    treesApi
      .takeLaunchFile()
      .then((path) => (path ? openFile(path) : undefined))
      .catch((failure: unknown) => console.warn("Could not read the launch file", failure));
  }, [ready]);

  useEffect(() => {
    const stop = listen<string>(OPEN_TREE_FILE_EVENT, (event) => {
      void openFile(event.payload);
    });
    return () => {
      void stop.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);
}
