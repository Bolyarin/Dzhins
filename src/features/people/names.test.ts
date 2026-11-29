import { describe, expect, it } from "vitest";
import { emptyName, type NameFields } from "../../api/people";
import { formatName, nameFormatSetting } from "./names";

function name(parts: Partial<NameFields>): NameFields {
  return { ...emptyName(), ...parts };
}

const ivan = name({ prefix: "д-р", given: "Иван", patronymic: "Георгиев", surname: "Петров" });

describe("formatName", () => {
  it("formats the three name formats", () => {
    expect(formatName(ivan, "givenSurname")).toBe("Иван Петров");
    expect(formatName(ivan, "givenPatronymicSurname")).toBe("Иван Георгиев Петров");
    expect(formatName(ivan, "surnameGiven")).toBe("Петров, Иван");
  });

  it("keeps the suffix and skips empty parts", () => {
    const junior = name({ given: "Иван", surname: "Петров", suffix: "мл." });
    expect(formatName(junior, "givenPatronymicSurname")).toBe("Иван Петров мл.");
    expect(formatName(junior, "surnameGiven")).toBe("Петров, Иван мл.");
    expect(formatName(name({ given: "Иван" }), "surnameGiven")).toBe("Иван");
    expect(formatName(name({ surname: "Петров" }), "surnameGiven")).toBe("Петров");
  });

  it("falls back to the nickname or maiden name", () => {
    expect(formatName(name({ nickname: "Баба Цвета" }), "givenSurname")).toBe("Баба Цвета");
    expect(formatName(name({ birthSurname: "Георгиева" }), "givenSurname")).toBe("Георгиева");
  });

  it("returns an empty string for a person without a name", () => {
    expect(formatName(emptyName(), "givenSurname")).toBe("");
  });
});

describe("name format setting", () => {
  it("defaults to given name + surname and remembers the choice", () => {
    expect(nameFormatSetting.get()).toBe("givenSurname");
    nameFormatSetting.set("surnameGiven");
    expect(nameFormatSetting.get()).toBe("surnameGiven");
    expect(localStorage.getItem("dzhins.nameFormat")).toBe('"surnameGiven"');
  });

  it("ignores a damaged or unknown stored value", () => {
    localStorage.setItem("dzhins.nameFormat", "{not json");
    expect(nameFormatSetting.get()).toBe("givenSurname");
    localStorage.setItem("dzhins.nameFormat", '"backwards"');
    expect(nameFormatSetting.get()).toBe("givenSurname");
  });
});
