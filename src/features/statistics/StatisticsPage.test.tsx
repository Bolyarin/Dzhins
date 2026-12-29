import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DateValue } from "../../lib/dates";
import { FakeBackend, eventData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

const inYear = (year: number): DateValue => ({ kind: "plain", start: { year } });

function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [maria, ivan] = backend.addPeople(
    personData("Мария", "Петрова", {
      sex: "female",
      events: [eventData("birth", inYear(1855)), eventData("death", inYear(1945))],
    }),
    personData("Иван", "Петров", {
      sex: "male",
      events: [eventData("birth", inYear(1850)), eventData("death", inYear(1920))],
    }),
  ) as number[];
  backend.statisticsAnswer = {
    people: 12345,
    bySex: { male: 6000, female: 6300, other: 0, unknown: 45 },
    living: 2345,
    deceased: 10000,
    couples: 4000,
    childrenPerCouple: 2.5,
    places: 310,
    sources: 42,
    media: 5000,
    maleNames: [
      { forms: ["Иван"], count: 400 },
      { forms: ["Георги"], count: 300 },
    ],
    femaleNames: [{ forms: ["Мария"], count: 500 }],
    surnames: [
      { forms: ["Петров", "Петрова"], count: 900 },
      { forms: ["Калина"], count: 3 },
    ],
    lifespan: { years: 73.3, people: 3 },
    maleLifespan: { years: 65, people: 2 },
    femaleLifespan: null,
    lifespanByCentury: [{ from: 1800, average: { years: 73.3, people: 3 } }],
    oldest: [
      { person: maria as number, years: 90 },
      { person: ivan as number, years: 70 },
    ],
    birthsByDecade: [
      { from: 1850, count: 2 },
      { from: 1860, count: 0 },
      { from: 1870, count: 1 },
    ],
    clans: [],
    withoutClan: 0,
  };
  return { backend, ids: { maria, ivan } as Record<string, number> };
}

const rows = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .map((row) => row.textContent ?? "");

describe("statistics", () => {
  it("shows the numbers, names, lifespans and births of the tree", async () => {
    const { ids } = openTree();
    renderApp("/statistics");

    const overview = await screen.findByRole("region", { name: "Общо" });
    expect(overview).toHaveTextContent("Хора12 345мъже 6000 · жени 6300 · неизвестен пол 45");
    expect(overview).toHaveTextContent("Живи2345починали: 10 000");
    expect(overview).toHaveTextContent("Двойки4000средно деца на двойка: 2,5");
    expect(overview).toHaveTextContent("Медийни файлове5000");

    expect(rows(screen.getByRole("table", { name: "Мъжки имена" }))).toEqual([
      "Иван400",
      "Георги300",
    ]);
    expect(rows(screen.getByRole("table", { name: "Фамилии" }))).toEqual([
      "Петров / Петрова900",
      "Калина3",
    ]);

    const lifespan = screen.getByRole("region", { name: "Продължителност на живота" });
    expect(lifespan).toHaveTextContent("Средна възраст при смърт73,3 г.от 3 души");
    expect(lifespan).toHaveTextContent("Мъже65 г.от 2 души");
    expect(lifespan).toHaveTextContent("Жени—");
    expect(rows(screen.getByRole("table", { name: "По век на раждане" }))).toEqual([
      "РодениСредна възрастХора",
      "1800–189973,3 г.3",
    ]);
    const oldest = screen.getByRole("table", { name: "Най-дълголетни" });
    expect(rows(oldest)).toEqual([
      "Мария Петрова 1855 – 194590 г.",
      "Иван Петров 1850 – 192070 г.",
    ]);
    expect(within(oldest).getByRole("link", { name: "Мария Петрова" })).toHaveAttribute(
      "href",
      `/people/${ids.maria}`,
    );

    const births = screen.getByRole("table", { name: "Раждания по десетилетия" });
    expect(rows(births)).toEqual(["ДесетилетиеРаждания", "1850–18592", "1860–18690", "1870–18791"]);
  });

  it("says when there is nothing to count", async () => {
    new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/statistics");

    expect(await screen.findByRole("region", { name: "Общо" })).toHaveTextContent("Хора0");
    expect(screen.getAllByText("Няма имена.")).toHaveLength(3);
    expect(screen.getByText("Няма хора с дата на раждане и смърт.")).toBeInTheDocument();
    expect(screen.getByText("Няма раждания с дата.")).toBeInTheDocument();
  });
});
