import { describe, expect, it } from "vitest";
import { compareText } from "./collation";

const sorted = (words: string[]) => [...words].sort(compareText);

describe("Bulgarian sorting", () => {
  it("follows the Bulgarian alphabet", () => {
    expect(sorted(["Явор", "Щерю", "Ъгъл", "Юлия", "Цветан", "Чавдар", "Шишков", "Ангел"])).toEqual(
      ["Ангел", "Цветан", "Чавдар", "Шишков", "Щерю", "Ъгъл", "Юлия", "Явор"],
    );
    expect(sorted(["Йордан", "Иван", "Калина"])).toEqual(["Иван", "Йордан", "Калина"]);
  });

  it("puts Cyrillic before Latin", () => {
    expect(sorted(["Anna", "Яна", "Zoe", "Ангел"])).toEqual(["Ангел", "Яна", "Anna", "Zoe"]);
  });

  it("ignores letter case", () => {
    expect(compareText("иван", "Иван")).toBe(0);
    expect(sorted(["петров", "Иванов", "АНГЕЛОВ"])).toEqual(["АНГЕЛОВ", "Иванов", "петров"]);
  });

  it("sorts numbers by value", () => {
    expect(sorted(["Иван 10", "Иван 9", "Иван 1"])).toEqual(["Иван 1", "Иван 9", "Иван 10"]);
  });
});
