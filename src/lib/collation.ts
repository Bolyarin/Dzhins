/**
 * Sorting by the Bulgarian alphabet (spec 6.3): Cyrillic before Latin, case and accents
 * ignored, numbers in number order. The order is the same whatever the UI language.
 */
const collator = new Intl.Collator("bg", { sensitivity: "base", numeric: true });

export function compareText(a: string, b: string): number {
  return collator.compare(a, b);
}
