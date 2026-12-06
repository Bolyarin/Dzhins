import { invoke } from "@tauri-apps/api/core";

/** Files the UI makes: reports (spec 7.4) and charts (spec 7.5). */
export const exportsApi = {
  /** Writes a PDF, PNG or SVG (as base64) to a full path ending in its extension. */
  save: (path: string, data: string) => invoke<void>("save_export", { path, data }),
  /** Opens a saved file in the program for its type. */
  open: (path: string) => invoke<void>("open_export", { path }),
};

/** UTF-8 text (an SVG) as base64. */
export function textBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
