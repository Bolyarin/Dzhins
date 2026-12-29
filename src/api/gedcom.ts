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

export type ImportWarningKind = "date" | "pointer" | "family" | "record" | "lines" | "decoding";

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

/** The export formats (spec 8.2). */
export const EXPORT_FORMATS = ["gedcom551", "gedcom551Zip", "gedcom7", "gedzip"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** The file extension of each format. */
export const EXPORT_EXTENSIONS: Record<ExportFormat, string> = {
  gedcom551: "ged",
  gedcom551Zip: "zip",
  gedcom7: "ged",
  gedzip: "gdz",
};

/** What happens to the living people (spec 8.2). */
export const LIVING_EXPORTS = ["all", "namesOnly", "hidden"] as const;
export type LivingExport = (typeof LIVING_EXPORTS)[number];

/** Which people around the chosen one a branch has (spec 8.2). */
export const BRANCH_KINDS = ["ancestors", "descendants", "both"] as const;
export type BranchKind = (typeof BRANCH_KINDS)[number];

/** Only a branch of the tree: a person and their ancestors, descendants or both. */
export interface Branch {
  person: number;
  kind: BranchKind;
  /** How many generations up or down; null for all of them. */
  generations: number | null;
  /** With the partners of everyone in the branch. */
  partners: boolean;
}

export interface ExportOptions {
  format: ExportFormat;
  living: LivingExport;
  notes: boolean;
  sources: boolean;
  media: boolean;
  /** "bg" or "en": the language of the labels in the file. */
  language: string;
  /** Only a branch; null for the whole tree. */
  branch: Branch | null;
  /** Only these people (spec 4.4), without a branch; null for the whole tree. */
  people: number[] | null;
}

/** What the export wrote (spec 8.2.1). */
export interface ExportReport {
  people: number;
  families: number;
  sources: number;
  repositories: number;
  media: number;
  /** Files put into the `.zip` or `.gdz`. */
  files: number;
  /** Living people exported with their names only or hidden. */
  livingLimited: number;
}

/** Calls into the Rust side (`src-tauri/src/commands/gedcom.rs`). */
export const gedcomApi = {
  preview: (path: string, encoding: TextEncoding | null = null) =>
    invoke<ImportPreview>("gedcom_preview", { path, encoding }),
  import: (path: string, folder: string, name: string, options: ImportOptions) =>
    invoke<ImportResult>("import_gedcom", { path, folder, name, options }),
  export: (path: string, options: ExportOptions) =>
    invoke<ExportReport>("export_gedcom", { path, options }),
};
