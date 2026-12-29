import { describe, expect, it } from "vitest";
import type { FamilyKind } from "../../api/families";
import type { Sex } from "../../api/people";
import type { StepKind } from "../../api/relationship";
import { kinshipTerm, reversed, stepTerms, type KinshipPath } from "./kinship";
import { withLocalWords } from "./kinshipWords";

const KIND: Record<string, StepKind> = { u: "parent", d: "child", s: "sibling", m: "partner" };
const SEX: Record<string, Sex> = { m: "male", f: "female", u: "unknown" };

/**
 * A path by letters: u (to a parent), d (to a child), s (to a sibling), m (to a partner),
 * and the sexes of everyone on it, from the first person: "us", "mmm" is the father's
 * brother of a man.
 */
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

function both(of: KinshipPath): [string, string] {
  return [kinshipTerm(of, "bg"), kinshipTerm(of, "en")];
}

describe("words for relationships", () => {
  it("name ancestors and descendants", () => {
    expect(both(path("u", "mm"))).toEqual(["баща", "father"]);
    expect(both(path("u", "mf"))).toEqual(["майка", "mother"]);
    expect(both(path("u", "mu"))).toEqual(["родител", "parent"]);
    expect(both(path("uu", "mmm"))).toEqual(["дядо", "grandfather"]);
    expect(both(path("uu", "mmu"))).toEqual(["дядо или баба", "grandparent"]);
    expect(both(path("uuu", "mmmm"))).toEqual(["прадядо", "great-grandfather"]);
    expect(both(path("uuuu", "mmmmf"))).toEqual(["прапрабаба", "great-great-grandmother"]);
    expect(both(path("uuuuu", "mmmmmm"))).toEqual(["прапрапрадядо", "3rd great-grandfather"]);
    expect(both(path("uuuuuuu", "mmmmmmmm"))).toEqual([
      "предшественик от 7-мо поколение",
      "5th great-grandfather",
    ]);
    expect(both(path("d", "mf"))).toEqual(["дъщеря", "daughter"]);
    expect(both(path("dd", "mmu"))).toEqual(["внуче", "grandchild"]);
    expect(both(path("ddd", "mmmm"))).toEqual(["правнук", "great-grandson"]);
    expect(both(path("dddddd", "mmmmmmf"))).toEqual([
      "потомка от 6-о поколение",
      "4th great-granddaughter",
    ]);
  });

  it("move the capital of a local word to the start of the prefix", () => {
    const local = withLocalWords({
      grandfather: { word: "Дедо" },
      grandson: { word: "Унук", definite: "Унука" },
    });
    const term = (of: KinshipPath) => kinshipTerm(of, "bg", local);
    expect(term(path("uu", "mmm"))).toBe("Дедо");
    expect(term(path("uuu", "mmmm"))).toBe("Прадедо");
    expect(term(path("uuuu", "mmmmm"))).toBe("Прапрадедо");
    expect(term(path("ddd", "mmmm"))).toBe("Праунук");
    // The definite form, in a chain.
    expect(term(path("uuum", "mmmmf"))).toBe("съпруга на Прадедото");
    expect(term(path("dddm", "mmmmf"))).toBe("съпруга на Праунука");
  });

  it("name brothers, sisters, uncles, aunts, nephews and nieces", () => {
    expect(both(path("s", "mm"))).toEqual(["брат", "brother"]);
    expect(both(path("s", "mf", { half: true }))).toEqual(["полусестра", "half-sister"]);
    expect(both(path("s", "mu"))).toEqual(["брат или сестра", "sibling"]);
    // Чичо on the father's side, вуйчо on the mother's, леля on both.
    expect(both(path("us", "mmm"))).toEqual(["чичо", "uncle"]);
    expect(both(path("us", "mfm"))).toEqual(["вуйчо", "uncle"]);
    expect(both(path("us", "mmf"))).toEqual(["леля", "aunt"]);
    expect(both(path("us", "mff"))).toEqual(["леля", "aunt"]);
    expect(both(path("us", "mmu"))).toEqual(["чичо или леля", "uncle or aunt"]);
    expect(both(path("us", "mum"))).toEqual(["чичо или вуйчо", "uncle"]);
    expect(both(path("sd", "mmm"))).toEqual(["племенник", "nephew"]);
    expect(both(path("sd", "mff"))).toEqual(["племенница", "niece"]);
  });

  it("name cousins", () => {
    expect(both(path("usd", "mmmm"))).toEqual(["братовчед", "first cousin"]);
    expect(both(path("usd", "mmmf"))).toEqual(["братовчедка", "first cousin"]);
    expect(both(path("uusdd", "mmmmmm"))).toEqual(["втори братовчед", "second cousin"]);
    expect(both(path("uusdd", "mmmmmf"))).toEqual(["втора братовчедка", "second cousin"]);
    expect(both(path("uuusddd", "mmmmmmmu"))).toEqual([
      "трети братовчед или трета братовчедка",
      "third cousin",
    ]);
    const eleventh = `${"u".repeat(11)}s${"d".repeat(11)}`;
    expect(both(path(eleventh, "m".repeat(24)))).toEqual(["11-и братовчед", "11th cousin"]);
    const twentyFirst = `${"u".repeat(21)}s${"d".repeat(21)}`;
    expect(kinshipTerm(path(twentyFirst, `${"m".repeat(43)}f`), "bg")).toBe("21-ва братовчедка");
  });

  it("say the rest as a chain of words", () => {
    // Cousins of another generation.
    expect(both(path("uusd", "mmmmm"))).toEqual([
      "братовчед на бащата",
      "first cousin once removed",
    ]);
    expect(both(path("uusd", "mfmmf"))).toEqual([
      "братовчедка на майката",
      "first cousin once removed",
    ]);
    expect(both(path("usdd", "mmmmm"))).toEqual(["син на братовчеда", "first cousin once removed"]);
    expect(both(path("uuusd", "mmmmmm"))).toEqual([
      "братовчед на дядото",
      "first cousin twice removed",
    ]);
    // Great-uncles and great-nephews.
    expect(both(path("uus", "mmmm"))).toEqual(["брат на дядото", "great-uncle"]);
    expect(both(path("uuus", "mmmmf"))).toEqual(["сестра на прадядото", "great-great-aunt"]);
    expect(both(path("sdd", "mmmm"))).toEqual(["внук на брата", "great-nephew"]);
    // In-laws without a word of their own.
    expect(both(path("musd", "mfmmm"))).toEqual(["братовчед на съпругата", "wife's first cousin"]);
    expect(both(path("smsd", "mmfmf"))).toEqual(["племенница на снахата", "sister-in-law's niece"]);
    expect(kinshipTerm(path("mu", "uuu"), "bg")).toBe("родител на съпруга или съпругата");
  });

  it("name in-laws", () => {
    expect(both(path("m", "mf"))).toEqual(["съпруга", "wife"]);
    expect(both(path("m", "fm"))).toEqual(["съпруг", "husband"]);
    expect(both(path("m", "mf", { couple: "cohabitation" }))).toEqual(["партньорка", "partner"]);
    // The husband's parents, the wife's parents.
    expect(both(path("mu", "fmm"))).toEqual(["свекър", "father-in-law"]);
    expect(both(path("mu", "fmf"))).toEqual(["свекърва", "mother-in-law"]);
    expect(both(path("mu", "mfm"))).toEqual(["тъст", "father-in-law"]);
    expect(both(path("mu", "mff"))).toEqual(["тъща", "mother-in-law"]);
    // The husband's brother and sister, the wife's brother and sister.
    expect(both(path("ms", "fmm"))).toEqual(["девер", "brother-in-law"]);
    expect(both(path("ms", "fmf"))).toEqual(["зълва", "sister-in-law"]);
    expect(both(path("ms", "mfm"))).toEqual(["шурей", "brother-in-law"]);
    expect(both(path("ms", "mff"))).toEqual(["балдъза", "sister-in-law"]);
    expect(both(path("md", "mff"))).toEqual(["доведена дъщеря", "stepdaughter"]);
    expect(both(path("um", "mfm"))).toEqual(["пастрок", "stepfather"]);
    expect(both(path("um", "mmf"))).toEqual(["мащеха", "stepmother"]);
    expect(both(path("dm", "mmf"))).toEqual(["снаха", "daughter-in-law"]);
    expect(both(path("dm", "mfm"))).toEqual(["зет", "son-in-law"]);
    expect(both(path("sm", "mfm"))).toEqual(["зет", "brother-in-law"]);
    expect(both(path("sm", "mmf"))).toEqual(["снаха", "sister-in-law"]);
    expect(both(path("usm", "mmmf"))).toEqual(["стрина", "aunt by marriage"]);
    expect(both(path("usm", "mfmf"))).toEqual(["вуйна", "aunt by marriage"]);
    expect(both(path("usm", "mmfm"))).toEqual(["свако", "uncle by marriage"]);
    // The husbands of two sisters, the wives of two brothers, the wife of the wife's brother.
    expect(both(path("msm", "mffm"))).toEqual(["баджанак", "wife's brother-in-law"]);
    expect(both(path("msm", "fmmf"))).toEqual(["етърва", "husband's sister-in-law"]);
    expect(both(path("msm", "mfmf"))).toEqual(["шуреница", "wife's sister-in-law"]);
    expect(both(path("dmu", "mmfm"))).toEqual(["сват", "son's father-in-law"]);
    expect(both(path("dmu", "mmff"))).toEqual(["сватя", "son's mother-in-law"]);
  });

  it("go both ways and step by step", () => {
    const uncle = path("us", "mmm");
    expect(kinshipTerm(reversed(uncle), "bg")).toBe("племенник");
    const wifesFather = path("mu", "mfm");
    expect(both(reversed(wifesFather))).toEqual(["зет", "son-in-law"]);
    expect(stepTerms(path("usd", "mmmf"), "bg")).toEqual(["баща", "брат", "дъщеря"]);
    expect(stepTerms(path("usd", "mmmf"), "en")).toEqual(["father", "brother", "daughter"]);
  });
});
