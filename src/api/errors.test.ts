import { describe, expect, it } from "vitest";
import i18n from "../i18n";
import { errorMessage, isAppError } from "./errors";

describe("errorMessage", () => {
  const t = i18n.t.bind(i18n);

  it("translates errors from the Rust side by their code", () => {
    expect(errorMessage(t, { code: "inUse", message: "locked" })).toBe(
      "Дървото вече е отворено в друг прозорец или програма.",
    );
    expect(errorMessage(t, { code: "io", message: "disk full" })).toBe(
      "Грешка при работа с файла: disk full",
    );
    const blocked = { code: "backupFolder", message: "D:\\Петрови - резервни копия (file)" };
    expect(errorMessage(t, blocked)).toBe(
      "Папката за резервни копия не може да се използва: D:\\Петрови - резервни копия (file)",
    );
    expect(errorMessage(i18n.getFixedT("en"), blocked)).toBe(
      "The backup folder cannot be used: D:\\Петрови - резервни копия (file)",
    );
  });

  it("falls back to a generic message for anything else", () => {
    expect(errorMessage(t, new Error("boom"))).toBe("Неочаквана грешка: boom");
    expect(errorMessage(t, { code: "somethingNew", message: "?" })).toMatch(/^Неочаквана грешка/);
    expect(errorMessage(t, "plain text")).toBe("Неочаквана грешка: plain text");
  });

  it("recognises only well-formed app errors", () => {
    expect(isAppError({ code: "notFound", message: "" })).toBe(true);
    expect(isAppError({ code: "notFound" })).toBe(false);
    expect(isAppError(null)).toBe(false);
    expect(isAppError("notFound")).toBe(false);
  });
});
