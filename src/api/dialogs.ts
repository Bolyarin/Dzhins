import { open, save } from "@tauri-apps/plugin-dialog";

/** Asks for a `.dzhins` file. Returns its path, or null if cancelled. */
export async function pickTreeFile(filterName: string): Promise<string | null> {
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: filterName, extensions: ["dzhins"] }],
  });
  return path ?? null;
}

/** Asks for a GEDCOM file to import (`.ged`, `.gdz` or `.zip`). Returns its path, or null. */
export async function pickGedcomFile(filterName: string): Promise<string | null> {
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: filterName, extensions: ["ged", "gdz", "zip"] }],
  });
  return path ?? null;
}

/** Asks for a `.dzhins` or a GEDCOM file. Returns its path, or null if cancelled. */
export async function pickTreeOrGedcomFile(filterName: string): Promise<string | null> {
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: filterName, extensions: ["dzhins", "ged", "gdz", "zip"] }],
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

/** Asks where to save a file of one type. Returns its path, or null if cancelled. */
export async function pickSaveFile(
  defaultPath: string,
  filterName: string,
  extension: string,
): Promise<string | null> {
  const path = await save({
    defaultPath,
    filters: [{ name: filterName, extensions: [extension] }],
  });
  return path ?? null;
}

/** Asks where to save a file of any type. Returns its path, or null if cancelled. */
export async function pickSaveAs(defaultPath: string): Promise<string | null> {
  const path = await save({ defaultPath });
  return path ?? null;
}
