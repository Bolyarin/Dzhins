import { describe, expect, it } from "vitest";
import { eventFromRow, newEventRow, parseTime } from "./eventRows";

describe("the event to save", () => {
  const filled = {
    dateText: "5.3.1890",
    time: "14:30",
    registeredText: "12.4.1891",
    bothRites: true,
  };

  it("keeps the registration only for a birth and both rites only for a marriage", () => {
    const birth = eventFromRow({ ...newEventRow("birth", 1), ...filled });
    expect(birth).toMatchObject({
      time: "14:30",
      registered: { kind: "plain", start: { year: 1891, month: 4, day: 12 } },
      bothRites: false,
    });
    for (const kind of ["civil_marriage", "church_marriage"] as const) {
      const marriage = eventFromRow({ ...newEventRow(kind, 1), ...filled });
      expect(marriage).toMatchObject({ time: "14:30", registered: null, bothRites: true });
    }
    const divorce = eventFromRow({ ...newEventRow("divorce", 1), ...filled });
    expect(divorce).toMatchObject({ time: "14:30", registered: null, bothRites: false });
  });

  it("has a time only on a known day, in either calendar", () => {
    const time = (dateText: string) =>
      eventFromRow({ ...newEventRow("birth", 1), ...filled, dateText }).time;
    expect(time("21.2.1890 ст. ст.")).toBe("14:30");
    for (const text of ["", "1890", "март 1890", "ок. 5.3.1890", "някога"]) {
      expect(time(text)).toBeNull();
    }
  });
});

describe("a typed time", () => {
  it("is read on the 24-hour clock, with or without a colon", () => {
    for (const text of ["09:30", "0930", "9:30", "930", "9.30", " 09:30 "]) {
      expect(parseTime(text)).toBe("09:30");
    }
    expect(parseTime("0030")).toBe("00:30");
    expect(parseTime("1230")).toBe("12:30");
    expect(parseTime("23:59")).toBe("23:59");
    expect(parseTime(" ")).toBe("");
  });

  it("is refused when it is not a time", () => {
    for (const text of ["24:00", "12:60", "9", "09:", "09:3", "09:30 PM", "сутринта"]) {
      expect(parseTime(text)).toBeNull();
    }
  });
});
