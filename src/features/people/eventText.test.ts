import { beforeEach, describe, expect, it } from "vitest";
import i18n, { type Language } from "../../i18n";
import { formatDate, type DateValue } from "../../lib/dates";
import { eventDateText, eventLabel } from "./eventText";

const birth: DateValue = { kind: "plain", start: { year: 1890, month: 3, day: 5 } };
const oldStyle: DateValue = {
  kind: "plain",
  calendar: "julian",
  start: { year: 1890, month: 2, day: 21 },
};
const registered: DateValue = { kind: "plain", start: { year: 1891, month: 4, day: 12 } };

const format = (language: Language) => (value: DateValue | null, convert?: boolean) =>
  value ? formatDate(value, { language, style: "long", convert }) : "";
const none = { date: null, time: null, registered: null };

describe("the text of an event", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("bg");
  });

  it("has the time after the date and when a birth was registered", () => {
    const text = (event: Partial<typeof none | object>, convert?: boolean) =>
      eventDateText(i18n.t, format("bg"), { ...none, ...event }, convert);
    expect(text({ date: birth })).toBe("5 март 1890");
    expect(text({ date: birth, time: "14:30" })).toBe("5 март 1890, 14:30");
    expect(text({ date: birth, registered })).toBe("5 март 1890 (записан 12 апр. 1891)");
    expect(text({ date: birth, time: "14:30", registered })).toBe(
      "5 март 1890, 14:30 (записан 12 апр. 1891)",
    );
    expect(text({ registered })).toBe("записан 12 апр. 1891");
    expect(text({})).toBe("");
    // The time follows the whole date, also when it is converted.
    expect(text({ date: oldStyle, time: "14:30" }, true)).toBe(
      "21 февр. 1890 ст. ст. (5 март 1890 н. ст.), 14:30",
    );
  });

  it("names the type, the user's own type and a marriage with both rites", () => {
    const { t } = i18n;
    expect(eventLabel(t, { kind: "birth" })).toBe("Раждане");
    expect(eventLabel(t, { kind: "other", customKind: "Кумство" })).toBe("Кумство");
    expect(eventLabel(t, { kind: "other", customKind: "" })).toBe("Друго");
    expect(eventLabel(t, { kind: "church_marriage", bothRites: false })).toBe("Църковен брак");
    expect(eventLabel(t, { kind: "church_marriage", bothRites: true })).toBe(
      "Граждански и църковен брак",
    );
  });

  it("is also in English", async () => {
    await i18n.changeLanguage("en");
    expect(eventDateText(i18n.t, format("en"), { date: birth, time: "14:30", registered })).toMatch(
      /1890, 14:30 \(registered .*1891\)$/,
    );
    expect(eventLabel(i18n.t, { kind: "civil_marriage", bothRites: true })).toBe(
      "Civil and church marriage",
    );
    await i18n.changeLanguage("bg");
  });
});
