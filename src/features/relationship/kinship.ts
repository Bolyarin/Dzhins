/**
 * The words for a relationship (spec 7.3), in Bulgarian and English. A path is cut into
 * parts that have a word ("брат", "братовчед", "свекър"); a path with no single word is
 * said as a chain: "братовчед на съпругата", "wife's first cousin".
 */
import type { FamilyKind } from "../../api/families";
import type { Sex } from "../../api/people";
import type { RelationPath, RelationStep, StepKind } from "../../api/relationship";
import type { Language } from "../../i18n";
import { STANDARD_WORDS, type BgWord, type BgWords } from "./kinshipWords";

/** What the words need to know about a path. */
export interface KinshipPath {
  /** The sexes of everyone on the path, from the first person to the second. */
  sexes: readonly Sex[];
  steps: readonly Pick<RelationStep, "kind" | "half" | "couple">[];
}

export function kinshipPath(path: RelationPath): KinshipPath {
  return { sexes: path.people.map((person) => person.sex), steps: path.steps };
}

const OPPOSITE: Record<StepKind, StepKind> = {
  parent: "child",
  child: "parent",
  sibling: "sibling",
  partner: "partner",
};

/** The same path from the second person to the first. */
export function reversed<P extends KinshipPath>(path: P): KinshipPath {
  return {
    sexes: [...path.sexes].reverse(),
    steps: [...path.steps].reverse().map((step) => ({ ...step, kind: OPPOSITE[step.kind] })),
  };
}

/** One letter per step: up to a parent, down to a child, across to a sibling, marriage. */
const LETTER: Record<StepKind, string> = { parent: "u", child: "d", sibling: "s", partner: "m" };

export type Gender = "m" | "f" | "n";

export function gender(sex: Sex | undefined): Gender {
  return sex === "male" ? "m" : sex === "female" ? "f" : "n";
}

/** A part of a path: its letters and the sexes from its first person to its last. */
interface Part {
  shape: string;
  sexes: readonly Gender[];
  half: boolean;
  couple: FamilyKind | null;
}

const w = (word: string, definite: string): BgWord => ({ word, definite });

/** All the words with "или"; the same word is said once. */
function either(...words: BgWord[]): BgWord {
  const joined = (forms: string[]) =>
    [...new Set(forms.flatMap((form) => form.split(" или ")))].join(" или ");
  return {
    word: joined(words.map((one) => one.word)),
    definite: joined(words.map((one) => one.definite)),
  };
}

function pick<T>(g: Gender, male: T, female: T, both: T): T {
  return g === "m" ? male : g === "f" ? female : both;
}

function bySex(g: Gender, male: BgWord, female: BgWord): BgWord {
  return pick(g, male, female, either(male, female));
}

/** "пра" before a word; a local word's capital moves to the start: "Дедо" — "Прадедо". */
function prefixed(prefix: string, word: BgWord): BgWord {
  const add = (form: string) =>
    prefix && /^\p{Lu}/u.test(form)
      ? prefix.charAt(0).toUpperCase() +
        prefix.slice(1) +
        form.charAt(0).toLowerCase() +
        form.slice(1)
      : prefix + form;
  return w(add(word.word), add(word.definite));
}

/**
 * The letters before the ending of an ordinal written with digits, as the spelling rules
 * have it: 1-ви, 2-ри, 3-ти, 7-ми, but 5-и, 6-о, 11-и.
 */
function bgOrdinalStem(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 19) return "";
  return ["", "в", "р", "т", "т", "", "", "м", "м", ""][n % 10] ?? "";
}

/** "6-о", "21-во", "7-мо" (поколение). */
export function bgNeuterOrdinal(n: number): string {
  return `${n}-${bgOrdinalStem(n)}о`;
}

const BG_ORDINALS_M = [
  "първи",
  "втори",
  "трети",
  "четвърти",
  "пети",
  "шести",
  "седми",
  "осми",
  "девети",
  "десети",
];

/** "втори" — "втория", "втора" — "втората"; with digits after the tenth. */
function bgOrdinal(n: number, g: "m" | "f"): BgWord {
  const word = BG_ORDINALS_M[n - 1];
  if (word) {
    return g === "m" ? w(word, `${word}я`) : w(`${word.slice(0, -1)}а`, `${word.slice(0, -1)}ата`);
  }
  const stem = bgOrdinalStem(n);
  return g === "m" ? w(`${n}-${stem}и`, `${n}-${stem}ия`) : w(`${n}-${stem}а`, `${n}-${stem}ата`);
}

function bgPhrase(adjective: BgWord, noun: string): BgWord {
  return w(`${adjective.word} ${noun}`, `${adjective.definite} ${noun}`);
}

function bgAncestor(n: number, g: Gender, words: BgWords): BgWord {
  if (n === 1) return pick(g, words.father, words.mother, words.parent);
  if (n <= 5) {
    const prefix = "пра".repeat(n - 2);
    return bySex(g, prefixed(prefix, words.grandfather), prefixed(prefix, words.grandmother));
  }
  const tail = ` от ${bgNeuterOrdinal(n)} поколение`;
  return g === "f"
    ? w(`предшественичка${tail}`, `предшественичката${tail}`)
    : w(`предшественик${tail}`, `предшественика${tail}`);
}

function bgDescendant(n: number, g: Gender, words: BgWords): BgWord {
  if (n === 1) return pick(g, words.son, words.daughter, words.child);
  if (n <= 5) {
    const prefix = "пра".repeat(n - 2);
    return prefixed(prefix, pick(g, words.grandson, words.granddaughter, words.grandchild));
  }
  const tail = ` от ${bgNeuterOrdinal(n)} поколение`;
  return g === "f"
    ? w(`потомка${tail}`, `потомката${tail}`)
    : w(`потомък${tail}`, `потомъка${tail}`);
}

function bgCousin(k: number, g: Gender, words: BgWords): BgWord {
  const { maleCousin, femaleCousin } = words;
  if (k === 1) return bySex(g, maleCousin, femaleCousin);
  return bySex(
    g,
    bgPhrase(bgOrdinal(k, "m"), maleCousin.word),
    bgPhrase(bgOrdinal(k, "f"), femaleCousin.word),
  );
}

/** Bulgarian words for one part, or null if it has none. */
function bgWord(part: Part, words: BgWords): BgWord | null {
  const { shape, sexes, half, couple } = part;
  const end = sexes[sexes.length - 1] ?? "n";
  if (/^u+$/.test(shape)) return bgAncestor(shape.length, end, words);
  if (/^d+$/.test(shape)) return bgDescendant(shape.length, end, words);
  const cousin = /^(u+)s(d+)$/.exec(shape);
  if (cousin && cousin[1]?.length === cousin[2]?.length) {
    return bgCousin(cousin[1]?.length ?? 1, end, words);
  }
  const [first = "n", second = "n"] = [sexes[1], sexes[2]];
  /** The word by the sex of the first person on the way; both words if it is not known. */
  const byFirst = (male: BgWord, female: BgWord) => bySex(first, male, female);
  switch (shape) {
    case "s":
      return half
        ? bySex(end, words.halfBrother, words.halfSister)
        : bySex(end, words.brother, words.sister);
    case "us":
      // Чичо is the father's brother, вуйчо the mother's; леля is either's sister.
      return bySex(
        end,
        byFirst(words.fathersBrother, words.mothersBrother),
        byFirst(words.fathersSister, words.mothersSister),
      );
    case "sd":
      return bySex(
        end,
        byFirst(words.brothersSon, words.sistersSon),
        byFirst(words.brothersDaughter, words.sistersDaughter),
      );
    case "m":
      return couple === "marriage"
        ? bySex(end, words.husband, words.wife)
        : bySex(end, words.malePartner, words.femalePartner);
    case "mu":
      // Свекър and свекърва are the husband's parents, тъст and тъща the wife's.
      if (first === "n" && end === "n") return null;
      return byFirst(
        bySex(end, words.husbandsFather, words.husbandsMother),
        bySex(end, words.wifesFather, words.wifesMother),
      );
    case "ms":
      if (first === "n" && end === "n") return null;
      return byFirst(
        bySex(end, words.husbandsBrother, words.husbandsSister),
        bySex(end, words.wifesBrother, words.wifesSister),
      );
    case "md":
      return pick(end, words.stepson, words.stepdaughter, words.stepchild);
    case "um":
      return bySex(end, words.stepfather, words.stepmother);
    case "dm":
      return bySex(end, words.childsHusband, words.childsWife);
    case "sm":
      return bySex(end, words.siblingsHusband, words.siblingsWife);
    case "usm":
      if (first === "m" && second === "m" && end === "f") return words.fathersBrothersWife;
      if (first === "f" && second === "m" && end === "f") return words.mothersBrothersWife;
      if (second === "f" && end === "m") {
        return byFirst(words.fathersSistersHusband, words.mothersSistersHusband);
      }
      return null;
    case "msm":
      if (first === "f" && second === "f" && end === "m") return words.wifesSistersHusband;
      if (first === "m" && second === "m" && end === "f") return words.husbandsBrothersWife;
      if (first === "f" && second === "m" && end === "f") return words.wifesBrothersWife;
      return null;
    case "dmu":
      return bySex(end, words.childsFatherInLaw, words.childsMotherInLaw);
    default:
      return null;
  }
}

const EN_ORDINAL_WORDS = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
];

/** "1st", "2nd", "3rd", "11th", "21st". */
function enOrdinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

/** "great-", "great-great-", "3rd great-". */
function greats(count: number): string {
  if (count <= 0) return "";
  return count <= 2 ? "great-".repeat(count) : `${enOrdinal(count)} great-`;
}

function enBySex(g: Gender, male: string, female: string, both: string): string {
  return pick(g, male, female, both);
}

function enCousin(up: number, down: number): string {
  const degree = Math.min(up, down);
  const removed = Math.abs(up - down);
  const name = `${EN_ORDINAL_WORDS[degree - 1] ?? enOrdinal(degree)} cousin`;
  if (removed === 0) return name;
  const times = removed === 1 ? "once" : removed === 2 ? "twice" : `${removed} times`;
  return `${name} ${times} removed`;
}

/** English words for one part, or null if it has none. */
function enWord(part: Part): string | null {
  const { shape, sexes, half, couple } = part;
  const end = sexes[sexes.length - 1] ?? "n";
  if (/^u+$/.test(shape)) {
    const n = shape.length;
    if (n === 1) return enBySex(end, "father", "mother", "parent");
    const prefix = greats(n - 2);
    return prefix + enBySex(end, "grandfather", "grandmother", "grandparent");
  }
  if (/^d+$/.test(shape)) {
    const n = shape.length;
    if (n === 1) return enBySex(end, "son", "daughter", "child");
    const prefix = greats(n - 2);
    return prefix + enBySex(end, "grandson", "granddaughter", "grandchild");
  }
  const uncle = /^(u+)s$/.exec(shape);
  if (uncle) {
    return greats((uncle[1]?.length ?? 1) - 1) + enBySex(end, "uncle", "aunt", "uncle or aunt");
  }
  const nephew = /^s(d+)$/.exec(shape);
  if (nephew) {
    return (
      greats((nephew[1]?.length ?? 1) - 1) + enBySex(end, "nephew", "niece", "nephew or niece")
    );
  }
  const cousin = /^(u+)s(d+)$/.exec(shape);
  if (cousin) return enCousin(cousin[1]?.length ?? 1, cousin[2]?.length ?? 1);
  switch (shape) {
    case "s":
      return (half ? "half-" : "") + enBySex(end, "brother", "sister", "sibling");
    case "m":
      return couple === "marriage" ? enBySex(end, "husband", "wife", "spouse") : "partner";
    case "mu":
      return enBySex(end, "father-in-law", "mother-in-law", "parent-in-law");
    case "ms":
    case "sm":
      return enBySex(end, "brother-in-law", "sister-in-law", "sibling-in-law");
    case "md":
      return enBySex(end, "stepson", "stepdaughter", "stepchild");
    case "um":
      return enBySex(end, "stepfather", "stepmother", "step-parent");
    case "dm":
      return enBySex(end, "son-in-law", "daughter-in-law", "child-in-law");
    case "usm":
      return enBySex(end, "uncle by marriage", "aunt by marriage", "uncle or aunt by marriage");
    default:
      return null;
  }
}

/** The part of the path between two of its people, by their places on it. */
function partOf({ sexes, steps }: KinshipPath, start: number, end: number): Part {
  const shape = steps
    .slice(start, end)
    .map((step) => LETTER[step.kind])
    .join("");
  return {
    shape,
    sexes: sexes.slice(start, end + 1).map(gender),
    half: steps[start]?.half === true && shape === "s",
    couple: shape === "m" ? (steps[start]?.couple ?? null) : null,
  };
}

/** The Bulgarian word for a whole path, or null if only a chain of words says it. */
export function singleBgWord(path: KinshipPath, words: BgWords): BgWord | null {
  return bgWord(partOf(path, 0, path.steps.length), words);
}

/** The English word for a whole path, or null if only a chain of words says it. */
export function singleEnWord(path: KinshipPath): string | null {
  return enWord(partOf(path, 0, path.steps.length));
}

/** How much a part is avoided in a chain: cousins are welcome, uncles and in-laws less. */
function weight(shape: string): number {
  if (/^u+sd+$/.test(shape)) return -shape.length;
  if (/^(u+s|sd+)$/.test(shape)) return 1;
  if (shape.includes("m") && shape.length > 1) return 2;
  return 0;
}

/**
 * Cuts the path into the fewest parts that have words (then the best liked), and gives
 * each part's words. Every single step has a word, so a cut always exists.
 */
function cut<T>(path: KinshipPath, word: (part: Part) => T | null): T[] {
  const n = path.steps.length;
  const best: ({ count: number; weight: number; words: T[] } | null)[] = [
    { count: 0, weight: 0, words: [] },
  ];
  for (let end = 1; end <= n; end++) {
    best[end] = null;
    for (let start = 0; start < end; start++) {
      const before = best[start];
      if (!before) continue;
      const part = partOf(path, start, end);
      const found = word(part);
      if (found === null) continue;
      const candidate = {
        count: before.count + 1,
        weight: before.weight + (end - start < n ? weight(part.shape) : 0),
        words: [...before.words, found],
      };
      const current = best[end];
      if (
        !current ||
        candidate.count < current.count ||
        (candidate.count === current.count && candidate.weight < current.weight)
      ) {
        best[end] = candidate;
      }
    }
  }
  return best[n]?.words ?? [];
}

/**
 * What the second person of the path is to the first: "чичо", "wife's first cousin".
 * `local` are the Bulgarian words to use instead of the standard ones.
 */
export function kinshipTerm(
  path: KinshipPath,
  language: Language,
  local: BgWords = STANDARD_WORDS,
): string {
  if (language === "bg") {
    // "братовчед на съпругата": the last part first, the others in the definite form.
    const words = cut(path, (part) => bgWord(part, local));
    return words
      .map((one, index) => (index === words.length - 1 ? one.word : one.definite))
      .reverse()
      .join(" на ");
  }
  return cut(path, enWord).join("'s ");
}

/** What each person of the path is to the one before: "баща", "брат", "съпруга". */
export function stepTerms(
  path: KinshipPath,
  language: Language,
  local: BgWords = STANDARD_WORDS,
): string[] {
  return path.steps.map((step, index) =>
    kinshipTerm({ sexes: path.sexes.slice(index, index + 2), steps: [step] }, language, local),
  );
}
