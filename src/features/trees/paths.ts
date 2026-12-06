/** The folder separator the path already uses ("\" on Windows). */
export function joinPath(folder: string, file: string): string {
  if (!folder) return file;
  const separator = folder.includes("/") && !folder.includes("\\") ? "/" : "\\";
  return folder.endsWith(separator) ? `${folder}${file}` : `${folder}${separator}${file}`;
}

/** Leaves out what a file name cannot have. */
export function fileNamePart(text: string): string {
  return text.replace(/[\\/:*?"<>|]/g, "").trim();
}
