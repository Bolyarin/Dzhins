import { describe, expect, it } from "vitest";
import type { FamilyKind } from "../../api/families";
import type { Sex } from "../../api/people";
import type { StepKind } from "../../api/relationship";
import { kinshipTerm, type KinshipPath } from "./kinship";
import { ENTRY_PATHS, explainPath, explainSteps, glossary } from "./kinshipExplanations";
import {
  STANDARD_WORDS,
  withLocalWords,
  WORD_GROUPS,
  WORD_IDS,
  type BgWord,
  type BgWords,
  type LocalWords,
  type WordId,
} from "./kinshipWords";

const KIND: Record<string, StepKind> = { u: "parent", d: "child", s: "sibling", m: "partner" };
const SEX: Record<string, Sex> = { m: "male", f: "female", u: "unknown" };

/** A path by letters, as in kinship.test.ts. */
function path(
  shape: string,
  sexes: string,
  options: { half?: boolean; couple?: FamilyKind } = {},
): KinshipPath {
  expect(sexes).toHaveLength(shape.length + 1);
  return {
    sexes: [...sexes].map((letter) => SEX[letter] ?? "unknown"),
    steps: [...shape].map((letter) => ({
      kind: KIND[letter] ?? "parent",
      half: options.half ?? false,
      couple: letter === "m" ? (options.couple ?? "marriage") : null,
    })),
  };
}

const bg = (shape: string, sexes: string, local: LocalWords = {}) =>
  explainPath(path(shape, sexes), "bg", withLocalWords(local));
const en = (shape: string, sexes: string) => explainPath(path(shape, sexes), "en");

function entry(id: WordId, local: LocalWords = {}) {
  return explainPath(ENTRY_PATHS[id], "bg", withLocalWords(local));
}

describe("explanations of the kinship words", () => {
  it("use a path for each entry that is said with the word of the entry", () => {
    // Words that are their own ids show which entry the path is said with.
    const ids = Object.fromEntries(
      WORD_IDS.map((id): [string, BgWord] => [id, { word: id, definite: id }]),
    ) as BgWords;
    for (const id of WORD_IDS) {
      expect(kinshipTerm(ENTRY_PATHS[id], "bg", ids).split(" или ")).toContain(id);
    }
  });

  it("say the standard words in plain words", () => {
    expect(entry("father")).toBe("мъжът, на когото си син или дъщеря");
    expect(entry("parent")).toBe("баща ти или майка ти");
    expect(entry("child")).toBe("човек, на когото си баща или майка");
    expect(entry("brother")).toBe("брат ти, син на баща ти и майка ти");
    expect(entry("halfSister")).toBe("дъщеря само на баща ти или само на майка ти");
    expect(entry("grandfather")).toBe("баща на баща ти или на майка ти");
    expect(entry("fathersBrother")).toBe("брат на баща ти");
    expect(entry("fathersSister")).toBe("сестра на баща ти");
    expect(entry("mothersSistersHusband")).toBe("мъж на леля ти, сестрата на майка ти");
    expect(entry("mothersBrothersWife")).toBe("жена на вуйчо ти, брата на майка ти");
    expect(entry("maleCousin")).toBe("син на брата или сестрата на баща ти или на майка ти");
    expect(entry("wife")).toBe("жената, с която сте в брак");
    expect(entry("malePartner")).toBe("мъжът, с когото сте двойка без отбелязан брак");
    expect(entry("stepfather")).toBe("мъж на майка ти, който не ти е баща");
    expect(entry("stepdaughter")).toBe("дъщеря на съпруга ти или на съпругата ти, но не и твоя");
    expect(entry("childsWife")).toBe("жена на сина ти");
    expect(entry("wifesSistersHusband")).toBe("мъж на сестрата на съпругата ти");
    expect(entry("childsFatherInLaw")).toBe("баща на съпруга или съпругата на детето ти");
  });

  it("use the local words", () => {
    const local = { father: { word: "тейко" }, fathersSistersHusband: { word: "калеко" } };
    expect(entry("fathersBrother", local)).toBe("брат на тейко ти");
    expect(entry("fathersSistersHusband", local)).toBe("мъж на леля ти, сестрата на тейко ти");
    expect(entry("grandfather", local)).toBe("тейко на тейко ти или на майка ти");
    expect(entry("brother", local)).toBe("брат ти, син на тейко ти и майка ти");
    // The corrected definite form, an article inside a phrase, a word for the husband.
    const others = {
      sister: { word: "сеса", definite: "сесъта" },
      mother: { word: "стара майка" },
      husband: { word: "стопанин" },
    };
    expect(entry("mothersSistersHusband", others)).toBe(
      "стопанин на леля ти, сесъта на старата ти майка",
    );
    expect(entry("husbandsFather", others)).toBe("баща на стопанина ти");
  });

  it("say both when a sex or a side is not known", () => {
    expect(bg("us", "mmu")).toBe("брат или сестра на баща ти");
    expect(bg("us", "mum")).toBe("брат на баща ти или на майка ти");
    expect(bg("s", "mu")).toBe("брат ти или сестра ти, дете на баща ти и майка ти");
    expect(bg("mu", "uuu")).toBe("баща или майка на съпруга ти или на съпругата ти");
    expect(bg("usm", "mumf")).toBe("жена на брата на баща ти или на майка ти");
    expect(en("us", "mmu")).toBe("your father's brother or sister");
    expect(en("us", "mum")).toBe("your father's or mother's brother");
  });

  it("follow the path of a built-up word or a chain", () => {
    expect(bg("uuu", "mmmm")).toBe("баща на дядо ти");
    expect(bg("ddd", "mmfm")).toBe("син на внучката ти");
    expect(bg("usd", "mmmm")).toBe("син на чичо ти, брата на баща ти");
    expect(bg("uusdd", "mmmfmm")).toBe("внук на сестрата на дядо ти");
    expect(bg("musd", "mfmmm")).toBe("син на брата на бащата на съпругата ти");
    expect(bg("u".repeat(7), "m".repeat(8))).toBe("баща на предшественика ти от 6-о поколение");
    expect(en("uusdd", "mmmfmm")).toBe("your grandfather's sister's grandson");
    expect(explainSteps(path("us", "mfm"), "bg")).toEqual([
      "жената, на която си син или дъщеря",
      "брат ти, син на баща ти и майка ти",
    ]);
  });
});

describe("the glossary", () => {
  it("has every entry of the set and examples of built-up words", () => {
    const groups = glossary("bg", withLocalWords({ grandfather: { word: "дедо" } }));
    expect(groups.map((group) => group.id)).toEqual([
      ...WORD_GROUPS.map((group) => group.id),
      "derived",
    ]);
    const entries = groups.flatMap((group) => group.entries);
    expect(entries.filter(({ id }) => id in STANDARD_WORDS)).toHaveLength(WORD_IDS.length);
    expect(entries).toContainEqual({
      id: "grandfather",
      word: "дедо",
      explanation: "баща на баща ти или на майка ти",
    });
    const derived = groups[groups.length - 1]?.entries.map(({ word, explanation }) => [
      word,
      explanation,
    ]);
    expect(derived).toContainEqual(["прадедо", "баща на дедо ти или на баба ти"]);
    expect(derived).toContainEqual([
      "втори братовчед",
      "внук на брата или сестрата на дедо ти или на баба ти",
    ]);
  });

  it("has each English word once, whatever the local words are", () => {
    const groups = glossary("en", withLocalWords({ father: { word: "тейко" } }));
    expect(groups).toEqual(glossary("en", STANDARD_WORDS));
    const entries = groups.flatMap((group) => group.entries);
    expect(new Set(entries.map(({ word }) => word)).size).toBe(entries.length);
    const texts = new Map(entries.map(({ word, explanation }) => [word, explanation]));
    expect(texts.get("aunt")).toBe("your father's or mother's sister");
    expect(texts.get("brother-in-law")).toBe(
      "your husband's or wife's brother, or your sister's husband",
    );
    expect(texts.get("first cousin")).toBe(
      "the child of your father's or mother's brother or sister",
    );
    expect([...texts].flat().join(" ")).not.toMatch(/[а-я]/i);
  });
});
