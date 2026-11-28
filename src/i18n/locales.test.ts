import { describe, expect, it } from "vitest";
import bg from "./locales/bg.json";
import en from "./locales/en.json";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

describe("locales", () => {
  const bgKeys = flatten(bg);
  const enKeys = flatten(en);

  it("Bulgarian and English have exactly the same keys", () => {
    expect([...enKeys.keys()].sort()).toEqual([...bgKeys.keys()].sort());
  });

  it("has no empty translations", () => {
    for (const [lang, keys] of [
      ["bg", bgKeys],
      ["en", enKeys],
    ] as const) {
      const empty = [...keys].filter(([, v]) => v.trim() === "").map(([k]) => `${lang}:${k}`);
      expect(empty).toEqual([]);
    }
  });
});
