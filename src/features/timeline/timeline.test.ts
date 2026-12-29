import { describe, expect, it } from "vitest";
import type { PersonBrief, Timeline, TimelineEvent } from "../../api/families";
import { emptyName } from "../../api/people";
import { dayNumber, type DateValue } from "../../lib/dates";
import { timelineRows, yearsBetween } from "./timeline";

const plain = (year: number, month?: number, day?: number): DateValue => ({
  kind: "plain",
  start: { year, ...(month ? { month } : {}), ...(day ? { day } : {}) },
});
const dayOf = (date: DateValue) =>
  dayNumber("gregorian", date.start?.year ?? 0, date.start?.month ?? 1, date.start?.day ?? 1);

function brief(id: number, given: string, birth: DateValue | null = null): PersonBrief {
  return {
    id,
    sex: "unknown",
    name: { ...emptyName(), given },
    birth,
    death: null,
    birthPlace: "",
    birthTime: null,
    birthRegistered: null,
    deceased: false,
    photo: null,
  };
}

let nextId = 1;
function event(
  kind: TimelineEvent["kind"],
  date: DateValue | null,
  relation: TimelineEvent["relation"],
  person: PersonBrief | null,
): TimelineEvent {
  return {
    id: nextId++,
    kind,
    customKind: "",
    time: null,
    registered: null,
    bothRites: false,
    date,
    sortDay: date ? dayOf(date) : null,
    place: "",
    description: "",
    relation,
    person,
  };
}

const ivanBirth = plain(1890, 3, 5);
const ivan = brief(1, "Иван", ivanBirth);
const father = brief(2, "Георги");
const child = brief(3, "Анна");

function personTimeline(): Timeline {
  return {
    subjects: [{ person: ivan, bornOn: dayOf(ivanBirth), diedOn: dayOf(plain(1960, 1, 1)) }],
    couples: [],
    events: [
      event("birth", plain(1860), "parent", father),
      event("birth", ivanBirth, "own", ivan),
      event("military", plain(1912, 10, 1), "own", ivan),
      event("residence", plain(1912), "own", ivan),
      event("birth", plain(1920, 3, 4), "child", child),
      event("death", plain(1958), "child", child),
      event("death", plain(1960, 1, 1), "own", ivan),
      event("death", plain(1975), "parent", father),
      event("occupation", null, "own", ivan),
      event("birth", null, "child", brief(4, "Без дата")),
    ],
  };
}

const kinds = (rows: { event: TimelineEvent }[]) =>
  rows.map((row) => `${row.event.kind}:${row.event.person?.name.given}`);

describe("the timeline", () => {
  it("counts whole years between two days", () => {
    const born = dayOf(plain(1890, 3, 5));
    expect(yearsBetween(born, dayOf(plain(1920, 3, 4)))).toBe(29);
    expect(yearsBetween(born, dayOf(plain(1920, 3, 5)))).toBe(30);
  });

  it("shows the relatives' events during the person's life, or none of them", () => {
    const all = timelineRows(personTimeline(), { relatives: true, lifetime: true });
    expect(kinds(all.dated)).toEqual([
      "birth:Иван",
      "military:Иван",
      "residence:Иван",
      "birth:Анна",
      "death:Анна",
      "death:Иван",
    ]);
    expect(kinds(all.undated.map((e) => ({ event: e })))).toEqual(["occupation:Иван"]);

    const own = timelineRows(personTimeline(), { relatives: false, lifetime: true });
    expect(own.dated.every((row) => row.event.relation === "own")).toBe(true);

    // On a couple's timeline every event is shown.
    const couple = timelineRows(personTimeline(), { relatives: true, lifetime: false });
    expect(couple.dated).toHaveLength(8);
    expect(couple.undated).toHaveLength(2);
  });

  it("marks the years, the long gaps and the ages", () => {
    const { dated } = timelineRows(personTimeline(), { relatives: true, lifetime: true });
    expect(dated.map((row) => row.year)).toEqual([1890, 1912, null, 1920, 1958, 1960]);
    // 1890 → 1912 and 1920 → 1958 are more than ten years apart.
    expect(dated.map((row) => row.gapAfter)).toEqual([22, null, null, 38, null, null]);
    // No age at the person's own birth; "about" when a date has no day.
    expect(dated[0]?.ages).toEqual([]);
    expect(dated[1]?.ages).toEqual([{ person: ivan, years: 22, about: false }]);
    expect(dated[2]?.ages).toEqual([{ person: ivan, years: 21, about: true }]);
    expect(dated[3]?.ages).toEqual([{ person: ivan, years: 29, about: false }]);
  });

  it("gives the ages of both partners on a couple's timeline", () => {
    const elenaBirth = plain(1895, 6, 1);
    const elena = brief(5, "Елена", elenaBirth);
    const timeline: Timeline = {
      subjects: [
        { person: ivan, bornOn: dayOf(ivanBirth), diedOn: null },
        { person: elena, bornOn: dayOf(elenaBirth), diedOn: null },
      ],
      couples: [],
      events: [
        event("birth", elenaBirth, "own", elena),
        event("church_marriage", plain(1919, 9, 14), "couple", null),
      ],
    };
    const { dated } = timelineRows(timeline, { relatives: true, lifetime: false });
    expect(dated[0]?.ages.map((age) => age.person.id)).toEqual([ivan.id]);
    expect(dated[1]?.ages.map((age) => [age.person.id, age.years])).toEqual([
      [ivan.id, 29],
      [elena.id, 24],
    ]);
  });
});
