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

/** Asks for any number of files. Returns their paths (none if cancelled). */
export async function pickFiles(): Promise<string[]> {
  const paths = await open({ multiple: true, directory: false });
  return paths ?? [];
}

/** Asks for a folder. Returns its path, or null if cancelled. */
export async function pickFolder(defaultPath?: string): Promise<string | null> {
  const path = await open({ multiple: false, directory: true, defaultPath });
  return path ?? null;
}
