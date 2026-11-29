import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import i18n from "../../i18n";
import { defaultSex, lifespan, relationNote, surnameFor } from "./relatives";

const t = i18n.t.bind(i18n) as TFunction;

describe("relatives helpers", () => {
  it("fits Bulgarian surnames to the sex", () => {
    expect(surnameFor("Петров", "female")).toBe("Петрова");
    expect(surnameFor("Петрова", "male")).toBe("Петров");
    expect(surnameFor("Иванова", "female")).toBe("Иванова");
    expect(surnameFor("Колев", "male")).toBe("Колев");
    expect(surnameFor("Калин", "female")).toBe("Калина");
    expect(surnameFor("Петровски", "female")).toBe("Петровска");
    expect(surnameFor("Петровска", "male")).toBe("Петровски");
    expect(surnameFor("Petrov", "female")).toBe("Petrova");
    expect(surnameFor("Petrova", "male")).toBe("Petrov");
    // Unknown sex or other surnames stay as they are.
    expect(surnameFor("Петров", "unknown")).toBe("Петров");
    expect(surnameFor("Смит", "female")).toBe("Смит");
    expect(surnameFor("  Петров ", "female")).toBe("Петрова");
  });

  it("writes years of life", () => {
    const year = (y: number) => ({ kind: "plain" as const, start: { year: y } });
    expect(lifespan(year(1890), year(1950), t)).toBe("1890–1950");
    expect(lifespan(year(1890), null, t)).toBe("р. 1890");
    expect(lifespan(null, year(1950), t)).toBe("п. 1950");
    expect(lifespan({ kind: "period", end: { year: 1945 } }, null, t)).toBe("р. 1945");
    expect(lifespan({ kind: "text", text: "отдавна" }, null, t)).toBe("");
  });

  it("starts a new relative with a likely sex", () => {
    expect(defaultSex("father", "female")).toBe("male");
    expect(defaultSex("mother", "male")).toBe("female");
    expect(defaultSex("partner", "male")).toBe("female");
    expect(defaultSex("partner", "female")).toBe("male");
    expect(defaultSex("partner", "unknown")).toBe("unknown");
    expect(defaultSex("child", "male")).toBe("unknown");
  });

  it("says how a child is related when it is not simply biological", () => {
    expect(relationNote(["biological", "biological"], ["Иван", "Мария"], t)).toBe("");
    expect(relationNote(["adopted", "adopted"], ["Иван", "Мария"], t)).toBe("осиновено");
    expect(relationNote(["biological", "step"], ["Иван", "Мария"], t)).toBe("доведено за Мария");
    // A missing partner does not count.
    expect(relationNote(["foster", "biological"], ["Иван", null], t)).toBe("приемно");
    expect(relationNote(["biological", "adopted"], ["Иван", null], t)).toBe("");
  });
});
