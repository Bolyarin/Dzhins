import { describe, expect, it } from "vitest";
import { eventFromRow, newEventRow } from "./eventRows";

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
