import { invoke } from "@tauri-apps/api/core";
import type { OpenTree } from "./trees";

/** Character sets of GEDCOM files (see `TextEncoding` in `src-tauri/src/gedcom/encoding.rs`). */
export const TEXT_ENCODINGS = ["utf8", "utf16", "ansel", "windows1251", "windows1252"] as const;
export type TextEncoding = (typeof TEXT_ENCODINGS)[number];

/** A name with two given names: is the second one the patronymic? */
export interface NameExample {
  given: string;
  patronymic: string;
  surname: string;
}

/** What is in a GEDCOM file, for the preview before the import (spec 8.1.1). */
export interface ImportPreview {
  version: string;
  program: string;
  encoding: TextEncoding;
  detectedEncoding: TextEncoding;
  decodeErrors: boolean;
  people: number;
  families: number;
  sources: number;
  repositories: number;
  media: number;
  patronymicCandidates: number;
  patronymicSuggested: boolean;
  patronymicExamples: NameExample[];
}

export interface ImportOptions {
  /** null: the one the app found. */
  encoding: TextEncoding | null;
  splitPatronymic: boolean;
  /** The language of labels written into the tree ("Данни от импорта"). */
  language: string;
}

export type ImportWarningKind =
  "date" | "pointer" | "family" | "record" | "lines" | "decoding" | "header";

export interface ImportWarning {
  kind: ImportWarningKind;
  line: number | null;
  text: string;
}

export interface MissingFile {
  file: string;
  /** An address on the internet: never downloaded. */
  online: boolean;
}

/** The report after the import (spec 8.1.1). */
export interface ImportReport {
  people: number;
  families: number;
  places: number;
  sources: number;
  repositories: number;
  media: number;
  missingFiles: MissingFile[];
  warnings: ImportWarning[];
  moreWarnings: number;
}

export interface ImportResult {
  tree: OpenTree;
  report: ImportReport;
}

/** Calls into the Rust side (`src-tauri/src/commands/gedcom.rs`). */
export const gedcomApi = {
  preview: (path: string, encoding: TextEncoding | null = null) =>
    invoke<ImportPreview>("gedcom_preview", { path, encoding }),
  import: (path: string, folder: string, name: string, options: ImportOptions) =>
    invoke<ImportResult>("import_gedcom", { path, folder, name, options }),
};
