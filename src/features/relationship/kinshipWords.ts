/** The Bulgarian words for relatives and the local words a user can put in their place (spec 7.3, 9). */

/** A Bulgarian word with its definite form ("брат" — "брата"). */
export interface BgWord {
  word: string;
  definite: string;
}

const w = (word: string, definite: string): BgWord => ({ word, definite });

/**
 * The standard words. Relatives that share a standard word but can have different local
 * ones have an entry each: the husband of the father's sister and of the mother's sister.
 */
export const STANDARD_WORDS = {
  father: w("баща", "бащата"),
  mother: w("майка", "майката"),
  parent: w("родител", "родителя"),
  son: w("син", "сина"),
  daughter: w("дъщеря", "дъщерята"),
  child: w("дете", "детето"),
  grandfather: w("дядо", "дядото"),
  grandmother: w("баба", "бабата"),
  grandson: w("внук", "внука"),
  granddaughter: w("внучка", "внучката"),
  grandchild: w("внуче", "внучето"),
  brother: w("брат", "брата"),
  sister: w("сестра", "сестрата"),
  halfBrother: w("полубрат", "полубрата"),
  halfSister: w("полусестра", "полусестрата"),
  fathersBrother: w("чичо", "чичото"),
  mothersBrother: w("вуйчо", "вуйчото"),
  fathersSister: w("леля", "лелята"),
  mothersSister: w("леля", "лелята"),
  fathersBrothersWife: w("стрина", "стрината"),
  mothersBrothersWife: w("вуйна", "вуйната"),
  fathersSistersHusband: w("свако", "свакото"),
  mothersSistersHusband: w("свако", "свакото"),
  brothersSon: w("племенник", "племенника"),
  brothersDaughter: w("племенница", "племенницата"),
  sistersSon: w("племенник", "племенника"),
  sistersDaughter: w("племенница", "племенницата"),
  maleCousin: w("братовчед", "братовчеда"),
  femaleCousin: w("братовчедка", "братовчедката"),
  husband: w("съпруг", "съпруга"),
  wife: w("съпруга", "съпругата"),
  malePartner: w("партньор", "партньора"),
  femalePartner: w("партньорка", "партньорката"),
  stepfather: w("пастрок", "пастрока"),
  stepmother: w("мащеха", "мащехата"),
  stepson: w("доведен син", "доведения син"),
  stepdaughter: w("доведена дъщеря", "доведената дъщеря"),
  stepchild: w("доведено дете", "доведеното дете"),
  husbandsFather: w("свекър", "свекъра"),
  husbandsMother: w("свекърва", "свекървата"),
  wifesFather: w("тъст", "тъстя"),
  wifesMother: w("тъща", "тъщата"),
  husbandsBrother: w("девер", "девера"),
  husbandsSister: w("зълва", "зълвата"),
  wifesBrother: w("шурей", "шурея"),
  wifesSister: w("балдъза", "балдъзата"),
  childsHusband: w("зет", "зетя"),
  childsWife: w("снаха", "снахата"),
  siblingsHusband: w("зет", "зетя"),
  siblingsWife: w("снаха", "снахата"),
  wifesSistersHusband: w("баджанак", "баджанака"),
  husbandsBrothersWife: w("етърва", "етървата"),
  wifesBrothersWife: w("шуреница", "шуреницата"),
  childsFatherInLaw: w("сват", "свата"),
  childsMotherInLaw: w("сватя", "сватята"),
} satisfies Record<string, BgWord>;

export type WordId = keyof typeof STANDARD_WORDS;

/** A word for every entry. */
export type BgWords = Readonly<Record<WordId, BgWord>>;

/** The entries as the settings show them. */
export const WORD_GROUPS = [
  { id: "parents", words: ["father", "mother", "parent", "son", "daughter", "child"] },
  {
    id: "grandparents",
    words: ["grandfather", "grandmother", "grandson", "granddaughter", "grandchild"],
  },
  { id: "siblings", words: ["brother", "sister", "halfBrother", "halfSister"] },
  {
    id: "uncles",
    words: [
      "fathersBrother",
      "fathersBrothersWife",
      "fathersSister",
      "fathersSistersHusband",
      "mothersBrother",
      "mothersBrothersWife",
      "mothersSister",
      "mothersSistersHusband",
    ],
  },
  { id: "nephews", words: ["brothersSon", "brothersDaughter", "sistersSon", "sistersDaughter"] },
  { id: "cousins", words: ["maleCousin", "femaleCousin"] },
  { id: "couples", words: ["husband", "wife", "malePartner", "femalePartner"] },
  {
    id: "step",
    words: ["stepfather", "stepmother", "stepson", "stepdaughter", "stepchild"],
  },
  {
    id: "inLaws",
    words: [
      "husbandsFather",
      "husbandsMother",
      "wifesFather",
      "wifesMother",
      "husbandsBrother",
      "husbandsSister",
      "wifesBrother",
      "wifesSister",
      "childsHusband",
      "childsWife",
      "siblingsHusband",
      "siblingsWife",
      "wifesSistersHusband",
      "husbandsBrothersWife",
      "wifesBrothersWife",
      "childsFatherInLaw",
      "childsMotherInLaw",
    ],
  },
] as const satisfies readonly { id: string; words: readonly WordId[] }[];

const STANDARD_DEFINITE = new Map(
  Object.values(STANDARD_WORDS).map(({ word, definite }) => [word, definite]),
);

/** The definite form of a noun by its ending: "калеко" — "калекото", "шурей" — "шурея". */
function definiteNoun(noun: string): string {
  if (/[ая]$/i.test(noun)) return `${noun}та`;
  if (/[оеиую]$/i.test(noun)) return `${noun}то`;
  if (/й$/i.test(noun)) return `${noun.slice(0, -1)}я`;
  if (/(тел|ар)$/i.test(noun)) return `${noun}я`;
  return `${noun}а`;
}

/** The definite form of an adjective: "стар" — "стария", "стара" — "старата". */
function definiteAdjective(adjective: string): string {
  if (/[ая]$/i.test(adjective)) return `${adjective}та`;
  if (/[ое]$/i.test(adjective)) return `${adjective}то`;
  if (/и$/i.test(adjective)) return `${adjective}я`;
  return `${adjective}ия`;
}

const PREPOSITIONS = new Set(["на", "по", "от", "за", "в", "с", "до", "при"]);

/** A simple guess at the definite form of a word or a phrase; the user can correct it. */
export function guessDefinite(word: string): string {
  const standard = STANDARD_DEFINITE.get(word);
  if (standard !== undefined) return standard;
  const [first = "", ...rest] = word.trim().split(/\s+/);
  if (!first) return "";
  // "стар баща" takes the article on the adjective, "баща по кръщене" on the noun.
  const noun = rest.length === 0 || PREPOSITIONS.has(rest[0] ?? "");
  return [noun ? definiteNoun(first) : definiteAdjective(first), ...rest].join(" ");
}

/** A local word; without a definite form of its own it has the guessed one. */
export interface LocalWord {
  word: string;
  definite?: string;
}

export type LocalWords = Readonly<Partial<Record<WordId, LocalWord>>>;

/** The standard words with the local ones in their places. */
export function withLocalWords(local: LocalWords): BgWords {
  const words: Record<WordId, BgWord> = { ...STANDARD_WORDS };
  for (const id of WORD_IDS) {
    const own = local[id];
    if (own) words[id] = w(own.word, own.definite ?? guessDefinite(own.word));
  }
  return words;
}

export const WORD_IDS = Object.keys(STANDARD_WORDS) as WordId[];
