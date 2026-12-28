import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DateValue } from "../../lib/dates";
import { FakeBackend, eventData, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { calendarFilters } from "./calendarSettings";

const on = (year: number, month: number, day: number, julian = false): DateValue => ({
  kind: "plain",
  ...(julian ? { calendar: "julian" as const } : {}),
  start: { year, month, day },
});

/**
 * Today is 5 March 2026. Иван (born 5.3.1990) and Елена married 14.3.2016; Георги was
 * born 21.2.1890 old style (5 March new style) and died 10.3.1960; Мара's birthday is
 * in April.
 */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [ivan, elena, georgi] = backend.addPeople(
    personData("Иван", "Петров", { sex: "male", events: [eventData("birth", on(1990, 3, 5))] }),
    personData("Елена", "Петрова", { sex: "female", events: [eventData("birth", on(1992, 6, 1))] }),
    personData("Георги", "Петров", {
      sex: "male",
      events: [eventData("birth", on(1890, 2, 21, true)), eventData("death", on(1960, 3, 10))],
    }),
    personData("Мара", "Петрова", { sex: "female", events: [eventData("birth", on(1950, 4, 2))] }),
  ) as number[];
  backend.addFamilies(
    familyData(ivan as number, elena as number, [], {
      events: [eventData("church_marriage", on(2016, 3, 14))],
    }),
  );
  return { backend, ids: { ivan, elena, georgi } as Record<string, number> };
}

const texts = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");

describe("the calendar", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 5, 10, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens on this month with today's birthdays and the upcoming days", async () => {
    const { ids } = openTree();
    renderApp("/calendar");

    const grid = await screen.findByRole("table", { name: "март 2026 г." });
    const today = within(grid).getByRole("button", { name: "5 март 2026 г." });
    expect(today).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(today).toHaveTextContent("Иван Петров"));
    expect(today).toHaveTextContent("Георги Петров");

    const day = await screen.findByRole("list", { name: "четвъртък, 5 март 2026 г." });
    expect(texts(day)).toEqual([
      // The old-style birth first: it is the older one.
      "Георги Петров — 136 г. от рождениетоРаждане: 21 февр. 1890 ст. ст. (5 март 1890 н. ст.)",
      "Иван Петров — навършва 36 г.Раждане: 5 март 1990",
    ]);
    expect(within(day).getByRole("link", { name: "Иван Петров" })).toHaveAttribute(
      "href",
      `/people/${ids.ivan}`,
    );

    const next = screen.getByRole("list", { name: "Следващите 30 дни" });
    const rows = texts(next);
    // From tomorrow: today's birthdays are above.
    expect(rows[0]).toMatch(/^вт, 10 март/);
    expect(rows.join("\n")).toContain("Георги Петров — 66 г. от смъртта");
    expect(rows.join("\n")).toContain(
      "Иван Петров и Елена Петрова — 10 г. от църковния бракюбилей",
    );
    expect(rows.at(-1)).toContain("Мара Петрова — навършва 76 г.");
  });

  it("has one anniversary for a marriage with both rites", async () => {
    const { backend, ids } = openTree();
    backend.addFamilies(
      familyData(ids.georgi as number, null, [], {
        events: [{ ...eventData("civil_marriage", on(1919, 3, 20)), bothRites: true }],
      }),
    );
    renderApp("/calendar");

    const next = await screen.findByRole("list", { name: "Следващите 30 дни" });
    // The day is a list item too, with its entries inside.
    const rows = texts(next).filter((row) => /^Георги.*брак/.test(row));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("107 г. от гражданския и църковния брак");
    expect(rows[0]).toContain("Граждански и църковен брак: 20 март 1919");
  });

  it("moves between months and shows the chosen day", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/calendar");

    await screen.findByRole("table", { name: "март 2026 г." });
    await user.click(screen.getByRole("button", { name: "Следващ месец" }));
    const april = await screen.findByRole("table", { name: "април 2026 г." });
    await user.click(within(april).getByRole("button", { name: "2 април 2026 г." }));
    expect(texts(await screen.findByRole("list", { name: "четвъртък, 2 април 2026 г." }))).toEqual([
      "Мара Петрова — навършва 76 г.Раждане: 2 апр. 1950",
    ]);

    await user.click(within(april).getByRole("button", { name: "3 април 2026 г." }));
    expect(screen.getByText("Няма рождени дни и годишнини.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Предишен месец" }));
    await user.click(screen.getByRole("button", { name: "Предишен месец" }));
    expect(await screen.findByRole("table", { name: "февруари 2026 г." })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Днес" }));
    const march = await screen.findByRole("table", { name: "март 2026 г." });
    expect(within(march).getByRole("button", { name: "5 март 2026 г." })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("filters, and living only leaves the living people's birthdays and couples", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/calendar");

    const day = await screen.findByRole("list", { name: "четвъртък, 5 март 2026 г." });
    await waitFor(() => expect(texts(day)).toHaveLength(2));
    await user.click(screen.getByRole("checkbox", { name: "Само живите" }));
    expect(texts(screen.getByRole("list", { name: "четвъртък, 5 март 2026 г." }))).toEqual([
      "Иван Петров — навършва 36 г.Раждане: 5 март 1990",
    ]);
    const next = texts(screen.getByRole("list", { name: "Следващите 30 дни" })).join("\n");
    expect(next).not.toContain("смъртта");
    expect(next).toContain("църковния брак");
    expect(screen.getByRole("checkbox", { name: "Смърт" })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: "Бракове" }));
    expect(texts(screen.getByRole("list", { name: "Следващите 30 дни" })).join("\n")).not.toContain(
      "брак",
    );
    expect(calendarFilters.get()).toEqual({
      births: true,
      marriages: false,
      deaths: true,
      livingOnly: true,
    });
  });
});
