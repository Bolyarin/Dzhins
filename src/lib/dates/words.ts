import type { Language } from "../../i18n";

/**
 * The words of dates in both languages. They live here and not in the locale files
 * because reading and writing dates must use exactly the same words: whatever
 * `format.ts` writes, `parse.ts` reads back, in either language.
 */

/** Short month names for showing dates, as in "21 февр. 1890" (spec 5.4). */
export const SHORT_MONTHS: Record<Language, readonly string[]> = {
  bg: [
    "яну.",
    "февр.",
    "март",
    "апр.",
    "май",
    "юни",
    "юли",
    "авг.",
    "септ.",
    "окт.",
    "ноем.",
    "дек.",
  ],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

/** Every spelling of each month that is understood when reading (lower case, no dot). */
const MONTH_SPELLINGS: readonly (readonly string[])[] = [
  ["януари", "яну", "ян", "january", "jan", "i"],
  ["февруари", "февр", "фев", "february", "feb", "ii"],
  ["март", "мар", "march", "mar", "iii"],
  ["април", "апр", "april", "apr", "iv"],
  ["май", "may", "v"],
  ["юни", "june", "jun", "vi"],
  ["юли", "july", "jul", "vii"],
  ["август", "авг", "august", "aug", "viii"],
  ["септември", "септ", "сеп", "september", "sept", "sep", "ix"],
  ["октомври", "окт", "october", "oct", "x"],
  ["ноември", "ноем", "ное", "november", "nov", "xi"],
  ["декември", "дек", "december", "dec", "xii"],
];

export const MONTHS_BY_WORD: ReadonlyMap<string, number> = new Map(
  MONTH_SPELLINGS.flatMap((spellings, index) => spellings.map((word) => [word, index + 1])),
);

export interface DateWords {
  about: string;
  calculated: string;
  estimated: string;
  before: string;
  after: string;
  between: string;
  and: string;
  from: string;
  to: string;
  julian: string;
  gregorian: string;
}

/** The words used when showing a date. */
export const DATE_WORDS: Record<Language, DateWords> = {
  bg: {
    about: "около",
    calculated: "изчислено",
    estimated: "приблизително",
    before: "преди",
    after: "след",
    between: "между",
    and: "и",
    from: "от",
    to: "до",
    julian: "ст. ст.",
    gregorian: "н. ст.",
  },
  en: {
    about: "about",
    calculated: "calculated",
    estimated: "estimated",
    before: "before",
    after: "after",
    between: "between",
    and: "and",
    from: "from",
    to: "to",
    julian: "O.S.",
    gregorian: "N.S.",
  },
};

/** Words that start a date with one point in time, longest first (lower case). */
export const QUALIFIERS: readonly (readonly [
  string,
  "about" | "calculated" | "estimated" | "before" | "after",
])[] = (
  [
    ["около", "about"],
    ["ок.", "about"],
    ["ок", "about"],
    ["about", "about"],
    ["abt.", "about"],
    ["abt", "about"],
    ["circa", "about"],
    ["ca.", "about"],
    ["ca", "about"],
    ["c.", "about"],
    ["approx.", "about"],
    ["approx", "about"],
    ["~", "about"],
    ["изчислено", "calculated"],
    ["изчислена", "calculated"],
    ["изч.", "calculated"],
    ["изч", "calculated"],
    ["calculated", "calculated"],
    ["calc.", "calculated"],
    ["calc", "calculated"],
    ["cal.", "calculated"],
    ["cal", "calculated"],
    ["приблизително", "estimated"],
    ["приблизителна", "estimated"],
    ["прибл.", "estimated"],
    ["прибл", "estimated"],
    ["estimated", "estimated"],
    ["est.", "estimated"],
    ["est", "estimated"],
    ["преди", "before"],
    ["before", "before"],
    ["bef.", "before"],
    ["bef", "before"],
    ["след", "after"],
    ["after", "after"],
    ["aft.", "after"],
    ["aft", "after"],
  ] as const
)
  .slice()
  .sort((a, b) => b[0].length - a[0].length);

/** Marks of old style and new style, anywhere in the text (lower case). */
export const CALENDAR_MARKS: Record<"julian" | "gregorian", readonly RegExp[]> = {
  julian: [
    /(?:по\s+)?стар(?:ия)?\s+стил/,
    /ст\.\s?ст\.?/,
    /(?<![a-z])o\.?\s?s\.?(?![a-z])/,
    /(?<![a-z])old\s+style(?![a-z])/,
    /(?<![a-z])julian(?![a-z])/,
    /юлиански?/,
    /@#djulian@/,
  ],
  gregorian: [
    /(?:по\s+)?нов(?:ия)?\s+стил/,
    /н\.\s?ст\.?/,
    /(?<![a-z])n\.?\s?s\.?(?![a-z])/,
    /(?<![a-z])new\s+style(?![a-z])/,
    /(?<![a-z])gregorian(?![a-z])/,
    /григориански?/,
    /@#dgregorian@/,
  ],
};
