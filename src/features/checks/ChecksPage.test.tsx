import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { DateValue } from "../../lib/dates";
import { FakeBackend, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

const on = (year: number): DateValue => ({ kind: "plain", start: { year } });

/** Стоян died before he was born, Мария had Анна at 58, Георги married at 12. */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [stoyan, maria, anna, georgi, stoyanka] = backend.addPeople(
    personData("Стоян", "Петров", { sex: "male" }),
    personData("Мария", "Петрова", { sex: "female" }),
    personData("Анна", "Петрова", { sex: "female" }),
    personData("Георги", "Илиев", { sex: "male" }),
    personData("Стоянка", "Илиева", { sex: "female" }),
  ) as number[];
  backend.addIssue("deathBeforeBirth", stoyan as number, {
    event: { id: 1, kind: "death", customKind: "", bothRites: false, date: on(1850) },
    compared: on(1890),
  });
  backend.addIssue("motherTooOld", maria as number, {
    otherId: anna as number,
    event: { id: 2, kind: "birth", customKind: "", bothRites: false, date: on(1948) },
    years: 58,
  });
  backend.addIssue("marriedTooYoung", georgi as number, {
    otherId: stoyanka as number,
    event: { id: 3, kind: "civil_marriage", customKind: "", bothRites: false, date: on(1912) },
    years: 12,
  });
  return { backend, maria: maria as number };
}

const group = (name: string) => screen.findByRole("list", { name });

describe("the data checks", () => {
  it("list the findings by kind, with links to the people", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/checks");

    expect(await screen.findByText("3 находки")).toBeVisible();
    expect(await group("Смърт преди раждането")).toHaveTextContent(
      "Стоян Петров — Смърт (1850) преди раждането (1890)",
    );
    expect(await group("Майка над 55 години")).toHaveTextContent(
      "Мария Петрова — На 58 години при раждането на Анна Петрова (1948)",
    );
    expect(await group("Брак под 14 години")).toHaveTextContent(
      "Георги Илиев — На 12 години при брака със Стоянка Илиева (1912)",
    );

    await user.click(screen.getByLabelText("Вид", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "Майка над 55 години (1)" }));
    await waitFor(() =>
      expect(screen.queryByRole("list", { name: "Смърт преди раждането" })).toBeNull(),
    );

    await user.click(
      within(await group("Майка над 55 години")).getByRole("link", { name: "Анна Петрова" }),
    );
    expect(await screen.findByRole("heading", { name: "Анна Петрова" })).toBeVisible();
  });

  it("hide what is not an error, as a step of the history", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/checks");

    const death = await group("Смърт преди раждането");
    await user.click(within(death).getByRole("button", { name: "Не е грешка" }));
    await waitFor(() =>
      expect(screen.queryByRole("list", { name: "Смърт преди раждането" })).toBeNull(),
    );
    expect(screen.getByText("2 находки")).toBeVisible();
    expect(screen.getByText("скрити: 1")).toBeVisible();
    expect(backend.dismissedIssues.size).toBe(1);
    expect(
      screen.getByRole("button", { name: /Отмени: „не е грешка“ за Стоян Петров/ }),
    ).toBeEnabled();

    await user.click(screen.getByRole("checkbox", { name: "Покажи скритите" }));
    const shown = await group("Смърт преди раждането");
    expect(shown).toHaveTextContent("(скрита)");
    await user.click(within(shown).getByRole("button", { name: "Върни" }));
    await waitFor(() => expect(screen.getByText("3 находки")).toBeVisible());
    expect(backend.dismissedIssues.size).toBe(0);
  });

  it("use thresholds that are remembered", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/checks");
    await group("Майка над 55 години");

    await user.click(screen.getByRole("button", { name: "Прагове" }));
    const mother = await screen.findByRole("textbox", { name: "Най-възрастна майка" });
    await user.clear(mother);
    await user.type(mother, "60");
    expect(await group("Майка над 60 години")).toBeVisible();
    expect(backend.callsTo("check_tree").at(-1)).toEqual({
      settings: {
        maxAge: 120,
        minParentAge: 13,
        maxMotherAge: 60,
        maxFatherAge: 80,
        minMarriageAge: 14,
      },
    });
    expect(JSON.parse(localStorage.getItem("dzhins.checkSettings") ?? "{}")).toMatchObject({
      maxMotherAge: 60,
    });

    await user.click(screen.getByRole("button", { name: "По подразбиране" }));
    expect(await group("Майка над 55 години")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Най-възрастна майка" })).toHaveValue("55");
  });

  it("find a birth registered before it happened, and name a marriage with both rites", async () => {
    const { backend, maria } = openTree();
    backend.addIssue("registeredBeforeBirth", maria, {
      event: { id: 4, kind: "birth", customKind: "", bothRites: false, date: on(1890) },
      compared: on(1889),
    });
    backend.addIssue("futureEvent", maria, {
      event: { id: 5, kind: "civil_marriage", customKind: "", bothRites: true, date: on(2190) },
    });
    renderApp("/checks");

    expect(await group("Записан преди раждането")).toHaveTextContent(
      "Мария Петрова — Записана (1889) преди раждането (1890)",
    );
    expect(await group("Събитие в бъдещето")).toHaveTextContent(
      "Мария Петрова — Граждански и църковен брак (2190) е в бъдещето",
    );
  });

  it("say so when there is nothing wrong, and are in the menu after the views", async () => {
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    backend.addPeople(personData("Иван", "Петров"));
    renderApp("/checks");
    expect(await screen.findByText("Не са открити грешки.")).toBeVisible();
    const links = screen.getAllByRole("link").map((link) => link.textContent);
    expect(links.indexOf("Проверка за грешки")).toBe(links.indexOf("Статистика") + 1);
  });
});
