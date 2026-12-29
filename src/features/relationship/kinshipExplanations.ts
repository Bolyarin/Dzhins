/**
 * What a kinship word means (spec 7.3), said to the user in plain words: "брат на баща ти",
 * "your father's brother". An explanation is made from a path and, in Bulgarian, from the
 * words of the set in use.
 */
import type { FamilyKind } from "../../api/families";
import type { Sex } from "../../api/people";
import type { StepKind } from "../../api/relationship";
import type { Language } from "../../i18n";
import {
  gender,
  kinshipTerm,
  singleBgWord,
  singleEnWord,
  type Gender,
  type KinshipPath,
} from "./kinship";
import {
  STANDARD_WORDS,
  WORD_GROUPS,
  type BgWord,
  type BgWords,
  type WordId,
} from "./kinshipWords";

/** A piece of a path that is said with one word: some parents up, some children down, one step. */
interface Link {
  kind: StepKind;
  count: number;
  end: Gender;
  half: boolean;
  married: boolean;
  /** The piece itself; one for each sex if the sex at its end is not known. */
  variants: KinshipPath[];
}

function link(path: KinshipPath, start: number, end: number): Link {
  const steps = path.steps.slice(start, end);
  const sexes = path.sexes.slice(start, end + 1);
  const kind = steps[0]?.kind ?? "parent";
  const last = gender(sexes[sexes.length - 1]);
  // A child of unknown sex has a word of its own ("дете", "внуче"); the others have two words.
  const ends: Sex[] = last === "n" && kind !== "child" ? ["male", "female"] : [];
  return {
    kind,
    count: steps.length,
    end: last,
    half: steps[0]?.half === true,
    married: steps[0]?.couple === "marriage",
    variants:
      ends.length > 0
        ? ends.map((sex) => ({ steps, sexes: [...sexes.slice(0, -1), sex] }))
        : [{ steps, sexes }],
  };
}

/** Cuts a path of two steps or more into at least two links, so a word is not explained by itself. */
function links(path: KinshipPath): Link[] {
  const { steps } = path;
  const found: Link[] = [];
  let start = 0;
  for (let end = 1; end <= steps.length; end++) {
    const kind = steps[end - 1]?.kind;
    const goesOn = (kind === "parent" || kind === "child") && steps[end]?.kind === kind;
    if (goesOn) continue;
    found.push(link(path, start, end));
    start = end;
  }
  if (found.length === 1 && steps.length > 1) {
    return [link(path, 0, steps.length - 1), link(path, steps.length - 1, steps.length)];
  }
  return found;
}

function unique(words: string[], separator: string): string {
  return [...new Set(words)].join(separator);
}

/** "баща ти"; with the article where Bulgarian wants it: "сина ти", "стария ти баща". */
function yours({ word, definite }: BgWord, article: boolean): string {
  const [first = "", ...rest] = (article || word.includes(" ") ? definite : word).split(" ");
  return [first, "ти", ...rest].join(" ");
}

function bgForms({ variants }: Link, words: BgWords): BgWord[] {
  return variants.flatMap((variant) => singleBgWord(variant, words) ?? []);
}

/** "баща ти", "баща ти или на майка ти": it comes after "на". */
function bgOwner(owner: Link, words: BgWords): string {
  const { kind, count, end, half } = owner;
  const bare =
    kind === "parent" ||
    (kind === "sibling" && !half) ||
    (kind === "child" && count === 1 && end === "f");
  return unique(
    bgForms(owner, words).map((form) => yours(form, !bare)),
    " или на ",
  );
}

/** The word the explanation begins with. A spouse is simply "мъж" or "жена", if there is no local word. */
function bgLead(lead: Link, words: BgWords): string {
  const forms = bgForms(lead, words).map(({ word }) => {
    if (word === STANDARD_WORDS.husband.word) return "мъж";
    if (word === STANDARD_WORDS.wife.word) return "жена";
    return word;
  });
  return unique(forms, " или ");
}

function byGender<T>(end: Gender, male: T, female: T, unknown: T): T {
  return end === "m" ? male : end === "f" ? female : unknown;
}

/** The nearest relatives are not explained by others but by what they are. */
function bgNearest({ kind, end, half, married }: Link, words: BgWords): string {
  const { father, mother, son, daughter, child, brother, sister } = words;
  const parents = `${yours(father, false)} или ${yours(mother, false)}`;
  switch (kind) {
    case "parent":
      return byGender(
        end,
        `мъжът, на когото си ${son.word} или ${daughter.word}`,
        `жената, на която си ${son.word} или ${daughter.word}`,
        parents,
      );
    case "child": {
      const who = byGender(
        end,
        "момче или мъж, на когото",
        "момиче или жена, на която",
        "човек, на когото",
      );
      return `${who} си ${father.word} или ${mother.word}`;
    }
    case "sibling": {
      const what = byGender(end, son.word, daughter.word, child.word);
      if (half) {
        return `${what} само на ${yours(father, false)} или само на ${yours(mother, false)}`;
      }
      const who = byGender(
        end,
        yours(brother, false),
        yours(sister, false),
        `${yours(brother, false)} или ${yours(sister, false)}`,
      );
      return `${who}, ${what} на ${yours(father, false)} и ${yours(mother, false)}`;
    }
    case "partner": {
      const who = byGender(end, "мъжът, с когото", "жената, с която", "човекът, с когото");
      return married ? `${who} сте в брак` : `${who} сте двойка без отбелязан брак`;
    }
  }
}

function shapeOf(path: KinshipPath): string {
  return path.steps.map((step) => step.kind).join(" ");
}

function explainBg(path: KinshipPath, words: BgWords): string {
  const chain = links(path);
  const [first, second] = chain;
  const last = chain[chain.length - 1];
  if (!first || !last) return "";
  if (chain.length === 1) return bgNearest(first, words);
  const lead = bgLead(last, words);
  const shape = shapeOf(path);

  // "мъж на леля ти, сестрата на баща ти": an uncle or an aunt is named, if it is known which.
  const throughUncle = shape === "parent sibling partner" || shape === "parent sibling child";
  if (throughUncle && second && first.end !== "n" && second.end !== "n") {
    const uncle = singleBgWord(
      { sexes: path.sexes.slice(0, 3), steps: path.steps.slice(0, 2) },
      words,
    );
    const sibling = bgForms(second, words)[0];
    if (uncle && sibling) {
      return `${lead} на ${yours(uncle, false)}, ${sibling.definite} на ${bgOwner(first, words)}`;
    }
  }

  const between = chain.slice(1, -1).reverse();
  const middle = between.map((one) =>
    unique(
      bgForms(one, words).map((form) => form.definite),
      " или ",
    ),
  );
  const text = [lead, ...middle, bgOwner(first, words)].join(" на ");
  if (shape === "parent partner") {
    const { father, mother, parent } = words;
    return `${text}, ${byGender(
      last.end,
      `който не ти е ${father.word}`,
      `която не ти е ${mother.word}`,
      `който не ти е ${parent.word}`,
    )}`;
  }
  if (shape === "partner child") {
    return `${text}, но не и ${byGender(last.end, "твой", "твоя", "твое")}`;
  }
  return text;
}

function enForms({ variants }: Link): string[] {
  return [...new Set(variants.flatMap((variant) => singleEnWord(variant) ?? []))];
}

/** "your father's brother"; "the son of your father's brother or sister" where it reads better. */
function enChain(chain: Link[]): string {
  const lead = chain[chain.length - 1];
  if (!lead) return "";
  const what = enForms(lead).join(" or ");
  const owners = chain.slice(0, -1).map(enForms);
  if (owners.length > 1 && (owners[owners.length - 1]?.length ?? 0) > 1) {
    return `the ${what} of ${enChain(chain.slice(0, -1))}`;
  }
  const owned = owners.map((forms) => forms.map((form) => `${form}'s`).join(" or "));
  return ["your", ...owned, what].join(" ");
}

function enNearest({ kind, end, half, married }: Link): string {
  switch (kind) {
    case "parent":
      return byGender(
        end,
        "the man whose son or daughter you are",
        "the woman whose son or daughter you are",
        "your father or mother",
      );
    case "child":
      return `${byGender(end, "a boy or man", "a girl or woman", "a person")} whose father or mother you are`;
    case "sibling": {
      const what = byGender(end, "a son", "a daughter", "a child");
      return half
        ? `${what} of only your father or only your mother`
        : `${what} of your father and mother`;
    }
    case "partner": {
      const who = byGender(end, "the man", "the woman", "the person");
      return married
        ? `${who} you are married to`
        : `${who} you are a couple with, with no marriage recorded`;
    }
  }
}

function explainEn(path: KinshipPath): string {
  const chain = links(path);
  const last = chain[chain.length - 1];
  if (!last) return "";
  if (chain.length === 1) return enNearest(last);
  const text = enChain(chain);
  const shape = shapeOf(path);
  if (shape === "parent partner") {
    return `${text}, not your ${byGender(last.end, "father", "mother", "parent")}`;
  }
  if (shape === "partner child") return `${text}, not your own`;
  return text;
}

/** What the second person of the path is to the first, who is "ти" ("you") in the text. */
export function explainPath(
  path: KinshipPath,
  language: Language,
  local: BgWords = STANDARD_WORDS,
): string {
  return language === "bg" ? explainBg(path, local) : explainEn(path);
}

/** The explanation of every word that `stepTerms` gives. */
export function explainSteps(
  path: KinshipPath,
  language: Language,
  local: BgWords = STANDARD_WORDS,
): string[] {
  return path.steps.map((step, index) =>
    explainPath({ sexes: path.sexes.slice(index, index + 2), steps: [step] }, language, local),
  );
}

const STEPS: Record<string, StepKind> = { u: "parent", d: "child", s: "sibling", m: "partner" };
const SEXES: Record<string, Sex> = { m: "male", f: "female", n: "unknown" };

/**
 * A path by letters: u (to a parent), d (to a child), s (to a sibling), m (to a partner),
 * and the sexes of the people after the first; n is any sex.
 */
function path(
  shape: string,
  sexes: string,
  { half = false, couple = "marriage" }: { half?: boolean; couple?: FamilyKind } = {},
): KinshipPath {
  return {
    sexes: ["unknown", ...[...sexes].map((letter) => SEXES[letter] ?? "unknown")],
    steps: [...shape].map((letter) => ({
      kind: STEPS[letter] ?? "parent",
      half,
      couple: letter === "m" ? couple : null,
    })),
  };
}

/** The path each entry of the word sets stands for. */
export const ENTRY_PATHS: Readonly<Record<WordId, KinshipPath>> = {
  father: path("u", "m"),
  mother: path("u", "f"),
  parent: path("u", "n"),
  son: path("d", "m"),
  daughter: path("d", "f"),
  child: path("d", "n"),
  grandfather: path("uu", "nm"),
  grandmother: path("uu", "nf"),
  grandson: path("dd", "nm"),
  granddaughter: path("dd", "nf"),
  grandchild: path("dd", "nn"),
  brother: path("s", "m"),
  sister: path("s", "f"),
  halfBrother: path("s", "m", { half: true }),
  halfSister: path("s", "f", { half: true }),
  fathersBrother: path("us", "mm"),
  mothersBrother: path("us", "fm"),
  fathersSister: path("us", "mf"),
  mothersSister: path("us", "ff"),
  fathersBrothersWife: path("usm", "mmf"),
  mothersBrothersWife: path("usm", "fmf"),
  fathersSistersHusband: path("usm", "mfm"),
  mothersSistersHusband: path("usm", "ffm"),
  brothersSon: path("sd", "mm"),
  brothersDaughter: path("sd", "mf"),
  sistersSon: path("sd", "fm"),
  sistersDaughter: path("sd", "ff"),
  maleCousin: path("usd", "nnm"),
  femaleCousin: path("usd", "nnf"),
  husband: path("m", "m"),
  wife: path("m", "f"),
  malePartner: path("m", "m", { couple: "cohabitation" }),
  femalePartner: path("m", "f", { couple: "cohabitation" }),
  stepfather: path("um", "fm"),
  stepmother: path("um", "mf"),
  stepson: path("md", "nm"),
  stepdaughter: path("md", "nf"),
  stepchild: path("md", "nn"),
  husbandsFather: path("mu", "mm"),
  husbandsMother: path("mu", "mf"),
  wifesFather: path("mu", "fm"),
  wifesMother: path("mu", "ff"),
  husbandsBrother: path("ms", "mm"),
  husbandsSister: path("ms", "mf"),
  wifesBrother: path("ms", "fm"),
  wifesSister: path("ms", "ff"),
  childsHusband: path("dm", "fm"),
  childsWife: path("dm", "mf"),
  siblingsHusband: path("sm", "fm"),
  siblingsWife: path("sm", "mf"),
  wifesSistersHusband: path("msm", "ffm"),
  husbandsBrothersWife: path("msm", "mmf"),
  wifesBrothersWife: path("msm", "fmf"),
  childsFatherInLaw: path("dmu", "nnm"),
  childsMotherInLaw: path("dmu", "nnf"),
};

export type GlossaryGroupId = (typeof WORD_GROUPS)[number]["id"] | "derived";

export interface GlossaryGroup {
  id: GlossaryGroupId;
  entries: { id: string; word: string; explanation: string }[];
}

/** Examples of the words that are made from others. */
const BG_DERIVED = [
  path("uuu", "nnm"),
  path("uuu", "nnf"),
  path("uuuu", "nnnm"),
  path("ddd", "nnm"),
  path("ddd", "nnf"),
  path("uusdd", "nnnnm"),
  path("uusdd", "nnnnf"),
];

/** The English words; one that stands for several relatives has a path for each. */
const EN_GROUPS: { id: GlossaryGroupId; words: KinshipPath[][] }[] = [
  {
    id: "parents",
    words: [
      [ENTRY_PATHS.father],
      [ENTRY_PATHS.mother],
      [ENTRY_PATHS.parent],
      [ENTRY_PATHS.son],
      [ENTRY_PATHS.daughter],
      [ENTRY_PATHS.child],
    ],
  },
  {
    id: "grandparents",
    words: [
      [ENTRY_PATHS.grandfather],
      [ENTRY_PATHS.grandmother],
      [ENTRY_PATHS.grandson],
      [ENTRY_PATHS.granddaughter],
      [ENTRY_PATHS.grandchild],
    ],
  },
  {
    id: "siblings",
    words: [
      [ENTRY_PATHS.brother],
      [ENTRY_PATHS.sister],
      [ENTRY_PATHS.halfBrother],
      [ENTRY_PATHS.halfSister],
    ],
  },
  {
    id: "uncles",
    words: [[path("us", "nm")], [path("us", "nf")], [path("usm", "nfm")], [path("usm", "nmf")]],
  },
  { id: "nephews", words: [[path("sd", "nm")], [path("sd", "nf")]] },
  { id: "cousins", words: [[path("usd", "nnn")]] },
  {
    id: "couples",
    words: [
      [ENTRY_PATHS.husband],
      [ENTRY_PATHS.wife],
      [path("m", "n", { couple: "cohabitation" })],
    ],
  },
  {
    id: "step",
    words: [
      [ENTRY_PATHS.stepfather],
      [ENTRY_PATHS.stepmother],
      [ENTRY_PATHS.stepson],
      [ENTRY_PATHS.stepdaughter],
      [ENTRY_PATHS.stepchild],
    ],
  },
  {
    id: "inLaws",
    words: [
      [path("mu", "nm")],
      [path("mu", "nf")],
      [path("ms", "nm"), ENTRY_PATHS.siblingsHusband],
      [path("ms", "nf"), ENTRY_PATHS.siblingsWife],
      [ENTRY_PATHS.childsHusband],
      [ENTRY_PATHS.childsWife],
    ],
  },
  {
    id: "derived",
    words: [
      [path("uuu", "nnm")],
      [path("uuuu", "nnnm")],
      [path("ddd", "nnm")],
      [path("uus", "nnm")],
      [path("uusdd", "nnnnn")],
      [path("uusd", "nnnn"), path("usdd", "nnnn")],
    ],
  },
];

/** Every word with its explanation: the Bulgarian ones of a set, or the English ones. */
export function glossary(language: Language, local: BgWords): GlossaryGroup[] {
  if (language !== "bg") {
    return EN_GROUPS.map(({ id, words }) => ({
      id,
      entries: words.map((paths) => {
        const word = paths[0] ? kinshipTerm(paths[0], language) : "";
        const explanation = paths.map((one) => explainPath(one, language)).join(", or ");
        return { id: word, word, explanation };
      }),
    }));
  }
  return [
    ...WORD_GROUPS.map((group) => ({
      id: group.id,
      entries: group.words.map((id) => ({
        id,
        word: local[id].word,
        explanation: explainPath(ENTRY_PATHS[id], language, local),
      })),
    })),
    {
      id: "derived",
      entries: BG_DERIVED.map((one, index) => ({
        id: String(index),
        word: kinshipTerm(one, language, local),
        explanation: explainPath(one, language, local),
      })),
    },
  ];
}
