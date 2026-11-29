/**
 * Search that understands Latin ↔ Cyrillic (spec 6.3): "Ivan" finds "Иван".
 *
 * Both the text and the query are turned into a "search key": lower case, no accents,
 * Cyrillic written in Latin letters by the official Bulgarian system, and the common
 * spelling variants folded together (Tsvetkov/Cvetkov, Stoyanov/Stoianov, Maria/Mariya,
 * Hristo/Khristo, Yordan/Jordan). A query matches when every word of it is found in the
 * text's key. Folding variants can give an extra match now and then, which is fine for a
 * search box.
 */

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ж: "zh",
  з: "z",
  и: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "sht",
  ъ: "a",
  ь: "y",
  ю: "yu",
  я: "ya",
  // Letters of neighbouring languages that turn up in old records.
  ы: "y",
  э: "e",
  ё: "yo",
  є: "ye",
  і: "i",
  ї: "yi",
  ў: "u",
  ђ: "dj",
  ј: "y",
  љ: "ly",
  њ: "ny",
  ћ: "ch",
  џ: "dzh",
  ѣ: "e",
  ѫ: "a",
};

/** Latin letters with a caron are Czech/Croatian-style spellings of Cyrillic sounds. */
const LATIN_WITH_CARON: Record<string, string> = {
  č: "ch",
  ć: "ch",
  š: "sh",
  ž: "zh",
  đ: "dj",
};

/** Spelling variants folded together, applied in order to the Latin text. */
const VARIANTS: [RegExp, string][] = [
  [/kh/g, "h"], // Khristo → Hristo
  [/ph/g, "f"],
  [/w/g, "v"], // Iwanow → Ivanov
  [/x/g, "ks"],
  [/q/g, "k"],
  [/tz/g, "ts"], // Tzvetkov → Tsvetkov
  [/c(?!h)/g, "ts"], // Cvetkov → Tsvetkov
  [/[jy]/g, "i"], // Stoyanov / Stoianov / Stojanov, Yordan / Iordan / Jordan
  [/i+/g, "i"], // Mariya → Mariia → Maria
];

/** The text in the form used for matching. */
export function searchKey(text: string): string {
  const plain = text
    .toLowerCase()
    .replace(/[čćšžđ]/g, (char) => LATIN_WITH_CARON[char] ?? char)
    // NFD splits "é" into "e" + accent and "й" into "и" + breve; the marks are dropped.
    // ("й" thus becomes "i", which is where "y" ends up after folding anyway.)
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
  let key = "";
  for (const char of plain) key += CYRILLIC_TO_LATIN[char] ?? char;
  for (const [pattern, replacement] of VARIANTS) key = key.replace(pattern, replacement);
  return key;
}

/** The keys of the words in a query; empty if the query is blank. */
export function queryKeys(query: string): string[] {
  return query
    .split(/\s+/)
    .map(searchKey)
    .filter((key) => key.length > 0);
}

/** True if every query word is found in the text's key (an empty query matches all). */
export function matchesKeys(textKey: string, keys: readonly string[]): boolean {
  return keys.every((key) => textKey.includes(key));
}
