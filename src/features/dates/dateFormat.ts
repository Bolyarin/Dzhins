import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { DEFAULT_LANGUAGE, isLanguage, type Language } from "../../i18n";
import {
  DATE_STYLES,
  formatDate,
  parseDate,
  type DateStyle,
  type DateValue,
} from "../../lib/dates";
import { storedValue, useStoredValue } from "../settings/preferences";

/** "5 март 1890" or "05.03.1890" (spec 9). */
export const dateStyleSetting = storedValue<DateStyle>("dzhins.dateFormat", "long", (value) =>
  (DATE_STYLES as readonly unknown[]).includes(value) ? (value as DateStyle) : undefined,
);

export function useDateStyle(): DateStyle {
  return useStoredValue(dateStyleSetting);
}

function useLanguage(): Language {
  const { i18n } = useTranslation();
  return isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LANGUAGE;
}

/**
 * Shows dates in the UI language and the chosen style. With `convert`, old-style dates
 * also get their new-style date: "21 февр. 1890 ст. ст. (5 март 1890 н. ст.)".
 */
export function useFormatDate(): (
  value: DateValue | null | undefined,
  convert?: boolean,
) => string {
  const language = useLanguage();
  const style = useDateStyle();
  return useCallback(
    (value, convert = false) => (value ? formatDate(value, { language, style, convert }) : ""),
    [language, style],
  );
}

/** What a date field shows for a saved date: the date in the chosen style, or "". */
export function dateToText(value: DateValue | null, format: (value: DateValue) => string): string {
  return value ? format(value) : "";
}

/** The date to save for what was typed: null when empty, free text when not a date. */
export function textToDate(text: string): DateValue | null {
  const result = parseDate(text);
  return result.status === "empty" ? null : result.value;
}
