import type { TFunction } from "i18next";
import { errorMessage, isAppError } from "../../api/errors";

/** The CSS colour of a label's colour name. */
export function labelColor(color: string): string {
  return `var(--mantine-color-${color}-filled)`;
}

/** The message for a label that could not be saved. */
export function labelError(t: TFunction, error: unknown): string {
  return isAppError(error) && error.code === "alreadyExists"
    ? t("labels.duplicate")
    : errorMessage(t, error);
}
