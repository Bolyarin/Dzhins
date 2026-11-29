import type { Language } from "../../i18n";
import { julianToGregorian } from "./calendar";
import type { DatePart, DateValue } from "./model";
import { DATE_WORDS, SHORT_MONTHS } from "./words";

/** How dates are shown (spec 9): "5 март 1890" or "05.03.1890". */
export const DATE_STYLES = ["long", "numeric"] as const;
export type DateStyle = (typeof DATE_STYLES)[number];

export interface DateFormatOptions {
  language: Language;
  style: DateStyle;
  /** Add the new-style date after an old-style one: "… ст. ст. (5 март 1890 н. ст.)". */
  convert?: boolean;
}

const twoDigits = (n: number) => String(n).padStart(2, "0");

export function formatPart(part: DatePart, language: Language, style: DateStyle): string {
  const { year, month, day } = part;
  if (month === undefined) return String(year);
  if (style === "numeric") {
    return day === undefined
      ? `${twoDigits(month)}.${year}`
      : `${twoDigits(day)}.${twoDigits(month)}.${year}`;
  }
  const name = SHORT_MONTHS[language][month - 1];
  return day === undefined ? `${name} ${year}` : `${day} ${name} ${year}`;
}

/** The date without the calendar mark, with each part written by `part`. */
function expression(value: DateValue, language: Language, part: (p: DatePart) => string): string {
  const words = DATE_WORDS[language];
  const { start, end } = value;
  switch (value.kind) {
    case "text":
      return value.text ?? "";
    case "plain":
      return start ? part(start) : "";
    case "about":
    case "calculated":
    case "estimated":
    case "before":
    case "after":
      return start ? `${words[value.kind]} ${part(start)}` : "";
    case "between":
      return start && end ? `${words.between} ${part(start)} ${words.and} ${part(end)}` : "";
    case "period":
      if (start && end) return `${words.from} ${part(start)} ${words.to} ${part(end)}`;
      if (start) return `${words.from} ${part(start)}`;
      return end ? `${words.to} ${part(end)}` : "";
  }
}

/**
 * The date as text: "около 1890", "между 1880 и 1885", "21 февр. 1890 ст. ст.". What this
 * writes, `parseDate` reads back to the same value, in either language and style.
 */
export function formatDate(value: DateValue, options: DateFormatOptions): string {
  const { language, style } = options;
  const main = expression(value, language, (p) => formatPart(p, language, style));
  if (value.kind === "text" || value.calendar !== "julian") return main;

  const words = DATE_WORDS[language];
  const marked = `${main} ${words.julian}`;
  const parts = [value.start, value.end].filter((p) => p !== undefined);
  // Only a full date converts to one new-style date.
  const convertible = parts.every((p) => p.month !== undefined && p.day !== undefined);
  if (!options.convert || !convertible) return marked;
  const converted = expression(value, language, (p) =>
    formatPart(julianToGregorian(p as Required<DatePart>), language, style),
  );
  return `${marked} (${converted} ${words.gregorian})`;
}
