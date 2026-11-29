import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useOpenTree } from "../features/trees/treeContext";

/** Keeps the window title ("Желеви — Джинс" / "Dzhins") in sync with the open tree and language. */
export function WindowTitleSync() {
  const { t } = useTranslation();
  const { tree } = useOpenTree();
  const title = tree ? t("app.windowTitle", { tree: tree.name }) : t("app.name");

  useEffect(() => {
    document.title = title;
    if (!isTauri()) return;
    getCurrentWindow()
      .setTitle(title)
      .catch((error: unknown) => console.warn("Could not set window title", error));
  }, [title]);

  return null;
}
