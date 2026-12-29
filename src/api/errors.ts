import type { TFunction } from "i18next";

/** Error codes sent by the Rust side (see `ErrorCode` in `src-tauri/src/error.rs`). */
export const ERROR_CODES = [
  "notFound",
  "alreadyExists",
  "invalidName",
  "notATree",
  "tooNew",
  "corrupt",
  "inUse",
  "treeIsOpen",
  "noTreeOpen",
  "recordNotFound",
  "recordInUse",
  "relationshipLoop",
  "alreadyRelated",
  "invalidInput",
  "notGedcom",
  "blockedType",
  "backupFolder",
  "io",
  "database",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface AppError {
  code: ErrorCode;
  message: string;
}

export function isAppError(error: unknown): error is AppError {
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as Record<string, unknown>;
  return (
    typeof message === "string" &&
    typeof code === "string" &&
    (ERROR_CODES as readonly string[]).includes(code)
  );
}

/** A translated, human-readable message for an error thrown by a command. */
export function errorMessage(t: TFunction, error: unknown): string {
  if (isAppError(error)) return t(`errors.${error.code}`, { details: error.message });
  const details = error instanceof Error ? error.message : String(error);
  return t("errors.unknown", { details });
}
