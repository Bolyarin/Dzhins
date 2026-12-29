import { describe, expect, it } from "vitest";
import type { Sex } from "../../api/people";
import type { StepKind } from "../../api/relationship";
import { kinshipTerm, reversed, stepTerms, type KinshipPath } from "./kinship";
import {
  guessDefinite,
  STANDARD_WORDS,
  withLocalWords,
  WORD_GROUPS,
  WORD_IDS,
  type LocalWords,
} from "./kinshipWords";
import { wordSetsSetting } from "./kinshipWordSets";

const KIND: Record<string, StepKind> = { u: "parent", d: "child", s: "sibling", m: "partner" };
const SEX: Record<string, Sex> = { m: "male", f: "female", u: "unknown" };

/** A path by letters, as in kinship.test.ts. */
function path(shape: string, sexes: string): KinshipPath {
  expect(sexes).toHaveLength(shape.length + 1);
  return {
    sexes: [...sexes].map((letter) => SEX[letter] ?? "unknown"),
    steps: [...shape].map((letter) => ({
      kind: KIND[letter] ?? "parent",
      half: false,
      couple: letter === "m" ? "marriage" : null,
    })),
  };
}

function say(local: LocalWords, shape: string, sexes: string) {
  return kinshipTerm(path(shape, sexes), "bg", withLocalWords(local));
}

describe("local kinship words", () => {
  it("tell the father's side from the mother's", () => {
    const local = { fathersSistersHusband: { word: "калеко" } };
    expect(say(local, "usm", "mmfm")).toBe("калеко");
    expect(say(local, "usm", "mffm")).toBe("свако");
    expect(say(local, "usm", "mufm")).toBe("калеко или свако");
    expect(say(local, "usmd", "mmfmm")).toBe("син на калекото");
    expect(say(local, "usmd", "mufmm")).toBe("син на калекото или свакото");

    const aunts = { fathersSister: { word: "лелка" }, mothersSister: { word: "тета" } };
    expect(say(aunts, "us", "mmf")).toBe("лелка");
    expect(say(aunts, "us", "mff")).toBe("тета");
    expect(say(aunts, "us", "muf")).toBe("лелка или тета");
    expect(say(aunts, "us", "muu")).toBe("чичо или вуйчо или лелка или тета");
  });

  it("tell a brother's children from a sister's, and the spouses of children and siblings", () => {
    const nephews = { brothersSon: { word: "братанец" }, sistersDaughter: { word: "сестрина" } };
    expect(say(nephews, "sd", "mmm")).toBe("братанец");
    expect(say(nephews, "sd", "mfm")).toBe("племенник");
    expect(say(nephews, "sd", "mum")).toBe("братанец или племенник");
    expect(say(nephews, "sd", "mmf")).toBe("племенница");
    expect(say(nephews, "sd", "mff")).toBe("сестрина");

    const spouses = { childsWife: { word: "булка" }, siblingsHusband: { word: "зетко" } };
    expect(say(spouses, "dm", "mmf")).toBe("булка");
    expect(say(spouses, "sm", "mmf")).toBe("снаха");
    expect(say(spouses, "sm", "mfm")).toBe("зетко");
    expect(say(spouses, "dm", "mfm")).toBe("зет");
  });

  it("say a word once when both sides have the same", () => {
    const same = {
      brothersSon: { word: "братанец" },
      sistersSon: { word: "братанец" },
      brothersDaughter: { word: "братанец" },
    };
    expect(say(same, "sd", "mum")).toBe("братанец");
    expect(say(same, "sd", "muu")).toBe("братанец или племенница");
  });

  it("are the base of great-grandparents and of the cousins by number", () => {
    const local = {
      grandfather: { word: "дедо" },
      grandchild: { word: "мъниче" },
      maleCousin: { word: "братучед" },
    };
    expect(say(local, "uu", "mmm")).toBe("дедо");
    expect(say(local, "uuu", "mmmm")).toBe("прадедо");
    expect(say(local, "uuuu", "mmmmm")).toBe("прапрадедо");
    expect(say(local, "uuu", "mmmu")).toBe("прадедо или прабаба");
    expect(say(local, "uuus", "mmmmm")).toBe("брат на прадедото");
    expect(say(local, "ddd", "mmmu")).toBe("прамъниче");
    expect(say(local, "uuuuuu", "mmmmmmm")).toBe("предшественик от 6-о поколение");
    expect(say(local, "usd", "mmmm")).toBe("братучед");
    expect(say(local, "uusdd", "mmmmmm")).toBe("втори братучед");
    expect(say(local, "uusddd", "mmmmmmm")).toBe("син на втория братучед");
  });

  it("have the user's own definite form in chains", () => {
    const local = { fathersSistersHusband: { word: "свак", definite: "свакът" } };
    expect(say(local, "usmd", "mmfmf")).toBe("дъщеря на свакът");
  });

  it("follow the set on the way back and on the path, and never change English", () => {
    const words = withLocalWords({ brothersSon: { word: "братанец" }, father: { word: "тейко" } });
    const uncle = path("us", "mmm");
    expect(kinshipTerm(reversed(uncle), "bg", words)).toBe("братанец");
    expect(stepTerms(uncle, "bg", words)).toEqual(["тейко", "брат"]);
    expect(kinshipTerm(reversed(uncle), "en", words)).toBe("nephew");
  });

  it("have a guessed definite form", () => {
    const guesses = {
      калеко: "калекото",
      тетинчо: "тетинчото",
      дедо: "дедото",
      тате: "татето",
      кака: "каката",
      стринка: "стринката",
      леля: "лелята",
      свак: "свака",
      шурей: "шурея",
      зет: "зетя",
      "доведен син": "доведения син",
      "стар баща": "стария баща",
      "стара майка": "старата майка",
      "баща по кръщене": "бащата по кръщене",
      "": "",
    };
    for (const [word, definite] of Object.entries(guesses)) {
      expect(guessDefinite(word)).toBe(definite);
    }
  });

  it("are all in the settings, once each", () => {
    const shown = WORD_GROUPS.flatMap((group): readonly string[] => group.words);
    expect([...shown].sort()).toEqual([...WORD_IDS].sort());
    expect(withLocalWords({})).toEqual(STANDARD_WORDS);
  });
});

describe("the stored word sets", () => {
  const read = (value: unknown) => {
    localStorage.setItem(
      "dzhins.kinshipWords",
      typeof value === "string" ? value : JSON.stringify(value),
    );
    return wordSetsSetting.get();
  };

  it("fall back to the standard words when they are damaged", () => {
    const none = { active: null, sets: [] };
    for (const damaged of ["{oops", "null", "[]", "7", { active: 1 }, { active: 1, sets: {} }]) {
      expect(read(damaged)).toEqual(none);
    }
    expect(read({ active: 1, sets: [null, 3, { id: "1", name: "а" }, { id: 1 }] })).toEqual(none);
  });

  it("keep what is not damaged", () => {
    const words = {
      father: { word: " тейко ", definite: 5 },
      mother: "майчо",
      son: { word: " " },
      unknown: { word: "х" },
    };
    expect(
      read({
        active: 9,
        sets: [
          { id: 1, name: "Наши", words },
          { id: 1, name: "Повторена", words: {} },
          { id: 2, name: "Празна", words: null },
        ],
      }),
    ).toEqual({
      active: null,
      sets: [
        { id: 1, name: "Наши", words: { father: { word: "тейко" } } },
        { id: 2, name: "Празна", words: {} },
      ],
    });
  });
});
