import { describe, expect, it } from "vitest";
import { matchesKeys, queryKeys, searchKey } from "./search";

function finds(query: string, text: string): boolean {
  return matchesKeys(searchKey(text), queryKeys(query));
}

describe("search", () => {
  it('"Ivan" finds "Иван" and the other way round', () => {
    expect(finds("Ivan", "Иван")).toBe(true);
    expect(finds("Иван", "Ivan")).toBe(true);
    expect(finds("ivan", "ИВАН ПЕТРОВ")).toBe(true);
  });

  it("uses the official Bulgarian transliteration", () => {
    const pairs: [string, string][] = [
      ["Georgi", "Георги"],
      ["Zhelev", "Желев"],
      ["Hristo", "Христо"],
      ["Tsvetkova", "Цветкова"],
      ["Chernev", "Чернев"],
      ["Shishkov", "Шишков"],
      ["Shterev", "Щерев"],
      ["Valchev", "Вълчев"],
      ["Yulia", "Юлия"],
      ["Yana", "Яна"],
      ["Yordan", "Йордан"],
      ["Sofia", "София"],
      ["Maria", "Мария"],
      ["Dimitar", "Димитър"],
    ];
    for (const [latin, cyrillic] of pairs) {
      expect(finds(latin, cyrillic), `${latin} → ${cyrillic}`).toBe(true);
    }
  });

  it("folds the common spelling variants", () => {
    const pairs: [string, string][] = [
      ["Cvetkov", "Цветков"],
      ["Tzvetkov", "Цветков"],
      ["Stoianov", "Стоянов"],
      ["Stojanov", "Стоянов"],
      ["Mariya", "Мария"],
      ["Khristo", "Христо"],
      ["Jordan", "Йордан"],
      ["Iordan", "Йордан"],
      ["Iwanow", "Иванов"],
      ["Čolakov", "Чолаков"],
      ["Žekov", "Жеков"],
    ];
    for (const [variant, cyrillic] of pairs) {
      expect(finds(variant, cyrillic), `${variant} → ${cyrillic}`).toBe(true);
    }
  });

  it("matches parts of words and ignores case", () => {
    expect(finds("пет", "Иван Петров")).toBe(true);
    expect(finds("PETR", "Иван Петров")).toBe(true);
  });

  it("needs every word of the query", () => {
    expect(finds("Иван Петров", "Иван Георгиев Петров")).toBe(true);
    expect(finds("petrov ivan", "Иван Петров")).toBe(true);
    expect(finds("Иван Стоянов", "Иван Петров")).toBe(false);
  });

  it("does not find what is not there", () => {
    expect(finds("Мария", "Иван Петров")).toBe(false);
    expect(finds("Georgi", "Иван")).toBe(false);
  });

  it("an empty query matches everything", () => {
    expect(queryKeys("   ")).toEqual([]);
    expect(finds("", "Иван")).toBe(true);
  });
});
