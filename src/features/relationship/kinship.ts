/**
 * The words for a relationship (spec 7.3), in Bulgarian and English. A path is cut into
 * parts that have a word ("брат", "братовчед", "свекър"); a path with no single word is
 * said as a chain: "братовчед на съпругата", "wife's first cousin".
 */
import type { FamilyKind } from "../../api/families";
import type { Sex } from "../../api/people";
import type { RelationPath, RelationStep, StepKind } from "../../api/relationship";
import type { Language } from "../../i18n";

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

type Gender = "m" | "f" | "n";

function gender(sex: Sex | undefined): Gender {
  return sex === "male" ? "m" : sex === "female" ? "f" : "n";
}

/** A part of a path: its letters and the sexes from its first person to its last. */
interface Part {
  shape: string;
  sexes: readonly Gender[];
  half: boolean;
  couple: FamilyKind | null;
}

/** A Bulgarian word with its definite form ("брат" — "брата"). */
interface BgWord {
  word: string;
  definite: string;
}

const w = (word: string, definite: string): BgWord => ({ word, definite });

function either(...words: BgWord[]): BgWord {
  return {
    word: words.map((one) => one.word).join(" или "),
    definite: words.map((one) => one.definite).join(" или "),
  };
}

function pick<T>(g: Gender, male: T, female: T, both: T): T {
  return g === "m" ? male : g === "f" ? female : both;
}

function bySex(g: Gender, male: BgWord, female: BgWord): BgWord {
  return pick(g, male, female, either(male, female));
}

function prefixed(prefix: string, word: BgWord): BgWord {
  return w(prefix + word.word, prefix + word.definite);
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

function bgAncestor(n: number, g: Gender): BgWord {
  if (n === 1) return pick(g, w("баща", "бащата"), w("майка", "майката"), w("родител", "родителя"));
  if (n <= 5) {
    const prefix = "пра".repeat(n - 2);
    return bySex(g, prefixed(prefix, w("дядо", "дядото")), prefixed(prefix, w("баба", "бабата")));
  }
  const tail = ` от ${bgNeuterOrdinal(n)} поколение`;
  return g === "f"
    ? w(`предшественичка${tail}`, `предшественичката${tail}`)
    : w(`предшественик${tail}`, `предшественика${tail}`);
}

function bgDescendant(n: number, g: Gender): BgWord {
  if (n === 1) return pick(g, w("син", "сина"), w("дъщеря", "дъщерята"), w("дете", "детето"));
  if (n <= 5) {
    const prefix = "пра".repeat(n - 2);
    return prefixed(
      prefix,
      pick(g, w("внук", "внука"), w("внучка", "внучката"), w("внуче", "внучето")),
    );
  }
  const tail = ` от ${bgNeuterOrdinal(n)} поколение`;
  return g === "f"
    ? w(`потомка${tail}`, `потомката${tail}`)
    : w(`потомък${tail}`, `потомъка${tail}`);
}

function bgCousin(k: number, g: Gender): BgWord {
  const male = k === 1 ? w("братовчед", "братовчеда") : bgPhrase(bgOrdinal(k, "m"), "братовчед");
  const female =
    k === 1 ? w("братовчедка", "братовчедката") : bgPhrase(bgOrdinal(k, "f"), "братовчедка");
  return bySex(g, male, female);
}

/** Bulgarian words for one part, or null if it has none. */
function bgWord(part: Part): BgWord | null {
  const { shape, sexes, half, couple } = part;
  const end = sexes[sexes.length - 1] ?? "n";
  if (/^u+$/.test(shape)) return bgAncestor(shape.length, end);
  if (/^d+$/.test(shape)) return bgDescendant(shape.length, end);
  const cousin = /^(u+)s(d+)$/.exec(shape);
  if (cousin && cousin[1]?.length === cousin[2]?.length) {
    return bgCousin(cousin[1]?.length ?? 1, end);
  }
  const [first, second] = [sexes[1], sexes[2]];
  switch (shape) {
    case "s":
      return half
        ? bySex(end, w("полубрат", "полубрата"), w("полусестра", "полусестрата"))
        : bySex(end, w("брат", "брата"), w("сестра", "сестрата"));
    case "us": {
      // Чичо is the father's brother, вуйчо the mother's; леля is either's sister.
      const chicho = w("чичо", "чичото");
      const vuycho = w("вуйчо", "вуйчото");
      const lelya = w("леля", "лелята");
      const brother = pick(first ?? "n", chicho, vuycho, either(chicho, vuycho));
      if (end === "m") return brother;
      if (end === "f") return lelya;
      return first === "m"
        ? either(chicho, lelya)
        : first === "f"
          ? either(vuycho, lelya)
          : either(chicho, vuycho, lelya);
    }
    case "sd":
      return bySex(end, w("племенник", "племенника"), w("племенница", "племенницата"));
    case "m":
      return couple === "marriage"
        ? bySex(end, w("съпруг", "съпруга"), w("съпруга", "съпругата"))
        : bySex(end, w("партньор", "партньора"), w("партньорка", "партньорката"));
    case "mu": {
      // Свекър and свекърва are the husband's parents, тъст and тъща the wife's.
      const husbands = bySex(end, w("свекър", "свекъра"), w("свекърва", "свекървата"));
      const wifes = bySex(end, w("тъст", "тъстя"), w("тъща", "тъщата"));
      if (first === "m") return husbands;
      if (first === "f") return wifes;
      return end === "n" ? null : either(husbands, wifes);
    }
    case "ms": {
      const husbands = bySex(end, w("девер", "девера"), w("зълва", "зълвата"));
      const wifes = bySex(end, w("шурей", "шурея"), w("балдъза", "балдъзата"));
      if (first === "m") return husbands;
      if (first === "f") return wifes;
      return end === "n" ? null : either(husbands, wifes);
    }
    case "md":
      return pick(
        end,
        w("доведен син", "доведения син"),
        w("доведена дъщеря", "доведената дъщеря"),
        w("доведено дете", "доведеното дете"),
      );
    case "um":
      return bySex(end, w("пастрок", "пастрока"), w("мащеха", "мащехата"));
    case "dm":
    case "sm":
      return bySex(end, w("зет", "зетя"), w("снаха", "снахата"));
    case "usm":
      if (first === "m" && second === "m" && end === "f") return w("стрина", "стрината");
      if (first === "f" && second === "m" && end === "f") return w("вуйна", "вуйната");
      if (second === "f" && end === "m") return w("свако", "свакото");
      return null;
    case "msm":
      if (first === "f" && second === "f" && end === "m") return w("баджанак", "баджанака");
      if (first === "m" && second === "m" && end === "f") return w("етърва", "етървата");
      if (first === "f" && second === "m" && end === "f") return w("шуреница", "шуреницата");
      return null;
    case "dmu":
      return bySex(end, w("сват", "свата"), w("сватя", "сватята"));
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
  const letters = path.steps.map((step) => LETTER[step.kind]).join("");
  const sexes = path.sexes.map(gender);
  const n = letters.length;
  const best: ({ count: number; weight: number; words: T[] } | null)[] = [
    { count: 0, weight: 0, words: [] },
  ];
  for (let end = 1; end <= n; end++) {
    best[end] = null;
    for (let start = 0; start < end; start++) {
      const before = best[start];
      if (!before) continue;
      const shape = letters.slice(start, end);
      const found = word({
        shape,
        sexes: sexes.slice(start, end + 1),
        half: path.steps[start]?.half === true && shape === "s",
        couple: shape === "m" ? (path.steps[start]?.couple ?? null) : null,
      });
      if (found === null) continue;
      const candidate = {
        count: before.count + 1,
        weight: before.weight + (end - start < n ? weight(shape) : 0),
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

/** What the second person of the path is to the first: "чичо", "wife's first cousin". */
export function kinshipTerm(path: KinshipPath, language: Language): string {
  if (language === "bg") {
    // "братовчед на съпругата": the last part first, the others in the definite form.
    const words = cut(path, bgWord);
    return words
      .map((one, index) => (index === words.length - 1 ? one.word : one.definite))
      .reverse()
      .join(" на ");
  }
  return cut(path, enWord).join("'s ");
}

/** What each person of the path is to the one before: "баща", "брат", "съпруга". */
export function stepTerms(path: KinshipPath, language: Language): string[] {
  return path.steps.map((step, index) =>
    kinshipTerm({ sexes: path.sexes.slice(index, index + 2), steps: [step] }, language),
  );
}
