import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { DateValue } from "../../lib/dates";
import { FakeBackend, eventData, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

const on = (year: number, month?: number, day?: number): DateValue => ({
  kind: "plain",
  start: { year, ...(month ? { month } : {}), ...(day ? { day } : {}) },
});

/** Георги → Иван + Елена → Анна, Иван + Стоянка; Иван went to war in 1912. */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [georgi, ivan, elena, anna, stoyanka] = backend.addPeople(
    personData("Георги", "Петров", {
      sex: "male",
      events: [eventData("birth", on(1860)), eventData("death", on(1925))],
    }),
    personData("Иван", "Петров", {
      sex: "male",
      events: [
        eventData("birth", on(1890, 3, 5)),
        { ...eventData("military", on(1912, 10, 1)), description: "Балканската война" },
        eventData("death", on(1960)),
        { ...eventData("occupation"), description: "учител" },
      ],
    }),
    personData("Елена", "Петрова", { sex: "female", events: [eventData("birth", on(1895, 6, 1))] }),
    personData("Анна", "Петрова", { sex: "female", events: [eventData("birth", on(1920, 3, 4))] }),
    personData("Стоянка", "Илиева", { sex: "female" }),
  ) as number[];
  backend.addFamilies(
    familyData(georgi as number, null, [ivan as number]),
    familyData(ivan as number, elena as number, [anna as number], {
      events: [eventData("church_marriage", on(1919, 9, 14))],
    }),
    familyData(ivan as number, stoyanka as number, [], {
      events: [eventData("civil_marriage", on(1950))],
    }),
  );
  return { backend, ids: { georgi, ivan, elena, anna, stoyanka } as Record<string, number> };
}

const items = async (name = "Времева линия") =>
  within(await screen.findByRole("list", { name }))
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");

describe("the timeline", () => {
  it("shows a person's events with their couples' and relatives', ages and gaps", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/timeline/${ids.ivan}`);

    await waitFor(async () => expect(await items()).toHaveLength(10));
    const rows = await items();
    expect(rows[0]).toContain("1890");
    expect(rows[0]).toContain("Раждане");
    expect(rows[1]).toContain("Раждане — партньорка Елена Петрова");
    expect(rows[1]).toContain("5 г.");
    expect(rows[2]).toContain("17 години");
    expect(rows[3]).toContain("Военна служба");
    expect(rows[3]).toContain("22 г.");
    expect(rows[3]).toContain("Балканската война");
    expect(rows[4]).toContain("Църковен брак — с Елена Петрова");
    expect(rows[5]).toContain("Раждане — дъщеря Анна Петрова");
    expect(rows[5]).toContain("29 г.");
    expect(rows[6]).toContain("Смърт — баща Георги Петров");
    expect(rows[6]).toContain("ок. 34 г.");
    expect(rows[7]).toContain("25 години");
    expect(rows[8]).toContain("Граждански брак — със Стоянка Илиева");
    // The father's birth was before Иван's: not shown.
    expect(rows.some((row) => row.includes("Раждане — баща"))).toBe(false);
    expect((await items("Без дата"))[0]).toContain("учител");

    await user.click(screen.getByRole("checkbox", { name: "Събития на роднините" }));
    await waitFor(async () => expect(await items()).toHaveLength(7));

    // A relative's name leads to their timeline.
    await user.click(screen.getByRole("link", { name: "Елена Петрова" }));
    await waitFor(async () => expect((await items())[0]).toContain("1895"));
  });

  it("shows a couple's timeline with the ages of both partners", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/timeline/${ids.ivan}`);
    await waitFor(async () => expect(await items()).toHaveLength(10));

    await user.click(screen.getByLabelText("Линия на", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "Иван Петров и Елена Петрова" }));
    await waitFor(async () => expect(await items()).toHaveLength(8));
    expect(backend.callsTo("family_timeline")).toHaveLength(1);
    const rows = await items();
    expect(rows[0]).toContain("Раждане — Иван Петров");
    expect(rows[1]).toContain("Раждане — Елена Петрова");
    expect(rows[1]).toContain("Иван: 5 г.");
    expect(rows[3]).toContain("Иван: 22 г. · Елена: 17 г.");
    expect(rows[4]).toContain("Църковен брак");
    expect(rows[5]).toContain("Раждане — дъщеря Анна Петрова");
    expect(rows[7]).toContain("Смърт — Иван Петров");
    expect(rows[7]).toContain("Иван: ок. 69 г. · Елена: ок. 64 г.");
    expect(screen.queryByRole("checkbox", { name: "Събития на роднините" })).toBeNull();
  });

  it("shows the time, when a birth was registered and one marriage with both rites", async () => {
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    const [ivan] = backend.addPeople(
      personData("Иван", "Петров", {
        events: [
          { ...eventData("birth", on(1890, 3, 5)), time: "14:30", registered: on(1891, 4, 12) },
        ],
      }),
    ) as [number];
    backend.addFamilies(
      familyData(ivan, null, [], {
        events: [{ ...eventData("church_marriage", on(1919, 9, 14)), bothRites: true }],
      }),
    );
    renderApp(`/timeline/${ivan}`);

    await waitFor(async () =>
      expect((await items()).filter((row) => row.includes("брак"))).toHaveLength(1),
    );
    const rows = (await items()).join("\n");
    expect(rows).toContain("5 март 1890, 14:30 (записан 12 апр. 1891)");
    expect(rows).toContain("Граждански и църковен брак");
  });

  it("is in the menu after the whole tree", async () => {
    openTree();
    renderApp("/timeline");
    await screen.findByRole("heading", { name: "Времева линия" });
    const links = screen.getAllByRole("link").map((link) => link.textContent);
    expect(links.indexOf("Времева линия")).toBe(links.indexOf("Цялото дърво") + 1);
  });
});
