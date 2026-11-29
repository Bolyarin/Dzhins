import { open } from "@tauri-apps/plugin-dialog";

/** Asks for a `.dzhins` file. Returns its path, or null if cancelled. */
export async function pickTreeFile(filterName: string): Promise<string | null> {
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: filterName, extensions: ["dzhins"] }],
  });
  return path ?? null;
}

/** Asks for a folder. Returns its path, or null if cancelled. */
export async function pickFolder(defaultPath?: string): Promise<string | null> {
  const path = await open({ multiple: false, directory: true, defaultPath });
  return path ?? null;
}
