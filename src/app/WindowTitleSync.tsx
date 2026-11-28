import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** Keeps the window title ("Джинс" / "Dzhins") in sync with the UI language. */
export function WindowTitleSync() {
  const { t } = useTranslation();
  const title = t("app.name");

  useEffect(() => {
    document.title = title;
    if (!isTauri()) return;
    getCurrentWindow()
      .setTitle(title)
      .catch((error: unknown) => console.warn("Could not set window title", error));
  }, [title]);

  return null;
}
