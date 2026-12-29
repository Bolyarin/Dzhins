import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { FakeBackend, eventData, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { DEFAULT_BOX_SETTINGS, boxSetting } from "../family/boxSettings";
import { peopleColumnsSetting, DEFAULT_COLUMNS } from "../people/peopleRows";

/** Петър Желев (1840–1901), his son Иван, Иван's son Димо and daughter Рада; Мария has no parents. */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const year = (value: number) => ({ kind: "plain" as const, start: { year: value } });
  const [petar, ivan, dimo, rada, maria] = backend.addPeople(
    personData("Петър", "Желев", {
      sex: "male",
      events: [eventData("birth", year(1840)), eventData("death", year(1901))],
    }),
    personData("Иван", "Желев", { sex: "male" }),
    personData("Димо", "Желев", { sex: "male" }),
    personData("Рада", "Желева", { sex: "female" }),
    personData("Мария", "Петрова", { sex: "female" }),
  ) as [number, number, number, number, number];
  backend.addFamilies(familyData(petar, null, [ivan]), familyData(ivan, null, [dimo, rada]));
  return { backend, petar, ivan, dimo, rada, maria };
}

const clanList = () => screen.findByRole("list", { name: "Джинсове" });

afterEach(() => {
  peopleColumnsSetting.set(DEFAULT_COLUMNS);
  boxSetting.set(DEFAULT_BOX_SETTINGS);
});

describe("clans in the profile", () => {
  it("say where they come from: the inherited ones first, each group by name", async () => {
    const user = userEvent.setup();
    const { backend, petar, dimo } = openTree();
    backend.addClans(
      { name: "Ангелови", people: [dimo] },
      { name: "Желеви", people: [petar] },
      { name: "Баневи", people: [petar] },
    );
    renderApp(`/people/${dimo}`);

    const rows = within(await clanList()).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Баневинаследен по бащина линия от Петър Желев (1840–1901)",
      "Желевинаследен по бащина линия от Петър Желев (1840–1901)",
      "Ангеловидобавен ръчно",
    ]);

    await user.click(within(rows[1]!).getByRole("link", { name: "Петър Желев" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Петър Желев" })).toBeVisible();
    await waitFor(async () => expect(await clanList()).toHaveTextContent("Желевидобавен ръчно"));
  });

  it("are created there, and go down the father line", async () => {
    const user = userEvent.setup();
    const { backend, petar, ivan, dimo, rada, maria } = openTree();
    renderApp(`/people/${petar}`);

    expect(await screen.findByText("Няма джинс.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Добави джинс" }));
    await waitFor(() => expect(screen.getByText("Още няма джинсове.")).toBeVisible());
    const name = screen.getByRole("textbox", { name: "Нов джинс" });
    await waitFor(() => expect(name).toHaveFocus());
    expect(screen.getByRole("button", { name: "Създай" })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "зелен" }));
    await user.type(name, "Желеви{Enter}");

    await waitFor(async () => expect(await clanList()).toHaveTextContent("Желевидобавен ръчно"));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Нов джинс" })).toBeNull());
    expect([...backend.clans.values()]).toMatchObject([{ name: "Желеви", color: "green" }]);
    for (const person of [petar, ivan, dimo, rada]) {
      expect(backend.clansOf(person)).toEqual(["Желеви"]);
    }
    expect(backend.clansOf(maria)).toEqual([]);

    // One step for creating and giving.
    await user.click(await screen.findByRole("button", { name: /Отмени: добавяне на джинс/ }));
    expect(await screen.findByText("Няма джинс.")).toBeVisible();
    expect(backend.clans.size).toBe(0);
  });

  it("are chosen from the list; a taken name keeps the form open", async () => {
    const user = userEvent.setup();
    const { backend, maria } = openTree();
    backend.addClans({ name: "Желеви" }, { name: "Баневи" });
    renderApp(`/people/${maria}`);

    await user.click(await screen.findByRole("button", { name: "Добави джинс" }));
    const first = await screen.findByRole("button", { name: "Баневи" });
    await waitFor(() => expect(first).toHaveFocus());
    await user.type(screen.getByRole("textbox", { name: "Нов джинс" }), "желеви{Enter}");
    expect(await screen.findByText("Вече има джинс с това име.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Желеви" }));
    await waitFor(() => expect(backend.clansOf(maria)).toEqual(["Желеви"]));
    await waitFor(async () => expect(await clanList()).toHaveTextContent("Желевидобавен ръчно"));
  });

  it("are taken off at once, with a message about the descendants", async () => {
    const user = userEvent.setup();
    const { backend, petar, ivan, dimo } = openTree();
    backend.addClans({ name: "Желеви", people: [petar] });
    renderApp(`/people/${ivan}`);

    await user.click(await screen.findByRole("button", { name: "Махни джинса Желеви" }));
    expect(
      await screen.findByText(
        "Джинсът „Желеви“ е махнат от Иван Желев и от потомците, които го имаха през него. Ctrl+Z го връща.",
      ),
    ).toBeInTheDocument();
    expect(backend.clansOf(petar)).toEqual(["Желеви"]);
    expect(backend.clansOf(dimo)).toEqual([]);

    // Given back it is inherited again.
    await user.click(screen.getByRole("button", { name: "Добави джинс" }));
    await user.click(await screen.findByRole("button", { name: "Желеви" }));
    await waitFor(async () => expect(await clanList()).toHaveTextContent("наследен"));
    expect(backend.clansOf(dimo)).toEqual(["Желеви"]);
  });

  it("name only the person when nobody else lost the clan", async () => {
    const user = userEvent.setup();
    const { backend, petar, dimo } = openTree();
    backend.addClans({ name: "Желеви", people: [petar] });
    renderApp(`/people/${dimo}`);

    await user.click(await screen.findByRole("button", { name: "Махни джинса Желеви" }));
    expect(
      await screen.findByText("Джинсът „Желеви“ е махнат от Димо Желев. Ctrl+Z го връща."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Няма джинс.")).toBeVisible();
  });
});

describe("clans in the tree settings", () => {
  it("are renamed, recoloured, described and deleted", async () => {
    const user = userEvent.setup();
    const { backend, petar } = openTree();
    const [zhelevi, banevi] = backend.addClans(
      { name: "Желеви", people: [petar] },
      { name: "Баневи" },
    ) as [number, number];
    renderApp("/tree-settings");

    const name = await screen.findByRole("textbox", { name: "Име на джинса Желеви" });
    const row = () =>
      screen
        .getAllByRole("listitem")
        .find((item) => within(item).queryByRole("textbox", { name: /Име на джинса Желев/ }))!;
    expect(row()).toHaveTextContent("4 души");
    await user.clear(name);
    await user.type(name, "баневи{Enter}");
    expect(await screen.findByText("Вече има джинс с това име.")).toBeVisible();
    await user.clear(name);
    // Leaving the field saves; what is typed in the note meanwhile stays.
    await user.type(name, "Желевци");
    const note = screen.getByRole("textbox", { name: "Бележка за Желеви" });
    await user.type(note, "от Баня");
    await waitFor(() => expect(backend.clans.get(zhelevi)?.name).toBe("Желевци"));
    expect(note).toHaveValue("от Баня");
    await user.tab();
    await waitFor(() =>
      expect(backend.clans.get(zhelevi)).toMatchObject({ name: "Желевци", note: "от Баня" }),
    );

    // An empty name goes back to the old one.
    await user.clear(name);
    await user.tab();
    expect(name).toHaveValue("Желевци");

    await user.click(screen.getByRole("button", { name: "Цвят на Желевци" }));
    const colours = await screen.findByRole("radiogroup", { name: "Цвят на Желевци" });
    await user.click(within(colours).getByRole("radio", { name: "оранжев" }));
    await waitFor(() => expect(backend.clans.get(zhelevi)?.color).toBe("orange"));
    expect(backend.clans.get(zhelevi)?.note).toBe("от Баня");

    await user.click(screen.getByRole("button", { name: "Изтрий джинса Баневи" }));
    let dialog = await screen.findByRole("dialog", { name: "Изтриване на джинс" });
    expect(dialog).toHaveTextContent("Джинсът „Баневи“ ще бъде изтрит.");
    await user.click(within(dialog).getByRole("button", { name: "Отказ" }));
    expect(backend.clans.has(banevi)).toBe(true);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Изтрий джинса Желевци" }));
    dialog = await screen.findByRole("dialog", { name: "Изтриване на джинс" });
    expect(dialog).toHaveTextContent("Джинсът „Желевци“ ще бъде махнат от 4 души и изтрит.");
    await user.click(within(dialog).getByRole("button", { name: "Изтрий" }));
    await waitFor(() => expect(backend.clans.has(zhelevi)).toBe(false));
    expect(backend.clansOf(petar)).toEqual([]);
  });
});

function personRows(): string[] {
  const table = screen.getByRole("table", { name: "Хора" });
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent ?? "");
}

describe("clans in the people list", () => {
  it("have a column and a filter in the address", async () => {
    const user = userEvent.setup();
    const { backend, petar, maria } = openTree();
    const [zhelevi] = backend.addClans(
      { name: "Желеви", people: [petar] },
      { name: "Петрови", people: [maria] },
      { name: "Баневи" },
    ) as [number];
    peopleColumnsSetting.set({ ...DEFAULT_COLUMNS, clans: true });
    renderApp(`/people?clan=${zhelevi}`);

    await waitFor(() => expect(screen.getByText("4 от 5")).toBeVisible());
    expect(screen.getByRole("columnheader", { name: "Джинс" })).toBeVisible();
    expect(personRows().every((row) => row.includes("Желеви"))).toBe(true);
    const filter = screen.getByLabelText("Джинс", { selector: "input" });
    expect(filter).toHaveValue("Желеви");

    // The form for a new person does not take the filter off.
    await user.keyboard("{Control>}[KeyN]{/Control}");
    await user.click(await screen.findByRole("button", { name: "Отказ" }));
    expect(screen.getByText("4 от 5")).toBeVisible();

    await user.click(filter);
    await user.click(await screen.findByRole("option", { name: "Баневи" }));
    expect(await screen.findByText("Никой няма този джинс.")).toBeVisible();
  });

  it("an unknown clan in the address does not filter", async () => {
    const { backend } = openTree();
    backend.addClans({ name: "Желеви" });
    renderApp("/people?clan=999");
    expect(await screen.findByText("5 души")).toBeVisible();
    await screen.findByLabelText("Джинс", { selector: "input" });
    expect(personRows()).toHaveLength(5);
  });

  it("are not needed for the list to work", async () => {
    const { backend } = openTree();
    backend.failNext("clans", "database");
    renderApp("/people");
    expect(await screen.findByText("Джинсовете не можаха да се заредят.")).toBeVisible();
    await waitFor(() => expect(personRows()).toHaveLength(5));
  });
});

describe("clans elsewhere", () => {
  it("show in the side panel of the family view", async () => {
    const { backend, petar, dimo } = openTree();
    backend.addClans({ name: "Желеви", people: [petar] });
    renderApp(`/family/${dimo}`);
    const panel = await screen.findByRole("complementary", { name: "Димо Желев" });
    const badge = await within(panel).findByTitle(
      "Желеви — наследен по бащина линия от Петър Желев (1840–1901)",
    );
    expect(badge).toHaveTextContent("Желеви");
  });

  it("are counted in the statistics, which lead to the list", async () => {
    const user = userEvent.setup();
    const { backend, petar, dimo, maria } = openTree();
    backend.addClans(
      { name: "Баневи" },
      { name: "Желеви", people: [petar] },
      { name: "Ангелови", people: [dimo] },
    );
    renderApp("/statistics");

    const table = await screen.findByRole("table", { name: "Джинсове" });
    expect(
      within(table)
        .getAllByRole("row")
        .map((row) => [...row.children].map((cell) => cell.textContent).join(" ")),
    ).toEqual([
      "Джинс Хора Мъже Жени Живи",
      "Желеви 4 3 1 3",
      "Ангелови 1 1 0 1",
      "Баневи 0 0 0 0",
    ]);
    const section = screen.getByRole("region", { name: "Джинсове" });
    expect(section).toHaveTextContent("Без джинс: 1 човек");
    expect(backend.clansOf(maria)).toEqual([]);

    await user.click(within(table).getByRole("link", { name: "Желеви" }));
    expect(await screen.findByText("4 от 5")).toBeVisible();
  });
});

describe("clans in the person boxes", () => {
  it("are off by default and turned on in the settings", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/settings");

    const line = await screen.findByRole("checkbox", { name: "Джинс" });
    const colour = screen.getByRole("checkbox", { name: "Оцветяване по джинс" });
    expect(line).not.toBeChecked();
    expect(colour).not.toBeChecked();
    expect(screen.queryByText("Петрови")).toBeNull();

    await user.click(line);
    expect(screen.getAllByText("Петрови")).toHaveLength(1);
    expect(screen.getByLabelText("Мъж")).toBeEnabled();
    await user.click(colour);
    expect(screen.getByLabelText("Мъж")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Цветове по подразбиране" })).toBeDisabled();
    expect(
      screen.getByText("Не се ползват, докато е включено „Оцветяване по джинс“."),
    ).toBeVisible();
    expect(boxSetting.get()).toMatchObject({ clan: true, colorByClan: true });
  });

  it("show the first clan and the number of the others in the family view", async () => {
    const { backend, petar, ivan, dimo } = openTree();
    backend.addClans(
      { name: "Желеви", people: [petar], color: "green" },
      { name: "Ангелови", people: [ivan], color: "red" },
    );
    boxSetting.set({ ...DEFAULT_BOX_SETTINGS, clan: true, colorByClan: true });
    renderApp(`/family/${ivan}`);

    const region = await screen.findByRole("region", { name: "Семеен изглед" });
    const box = (id: number) => region.querySelector<HTMLElement>(`[data-person="${id}"]`)!;
    // The inherited one is first.
    await waitFor(() => expect(box(ivan)).toHaveTextContent("Желеви +1"));
    expect(box(ivan).title).toBe("Иван Желев\nЖелеви\nАнгелови");
    expect(box(ivan).style.getPropertyValue("--box-color")).toBe("#40c057");
    expect(box(dimo)).toHaveTextContent("Ангелови +1");
    expect(box(petar)).toHaveTextContent("Желеви");
  });

  it("colour the boxes of a chart; nobody's colour is no strip", async () => {
    const { backend, petar, ivan } = openTree();
    backend.addClans({ name: "Желеви", people: [ivan], color: "green" });
    boxSetting.set({ ...DEFAULT_BOX_SETTINGS, colorByClan: true });
    renderApp(`/ancestors/${ivan}`);

    const chart = await screen.findByRole("region", { name: "Предци" });
    const box = await within(chart).findByRole("button", { name: /Иван Желев/ });
    await waitFor(() => expect(box.querySelector('rect[fill="#40c057"]')).not.toBeNull());
    expect(box.querySelector("title")).toHaveTextContent("Желеви");
    const father = within(chart).getByRole("button", { name: /Петър Желев/ });
    expect(father.querySelector("rect[fill]")).toBeNull();
    expect(backend.clansOf(petar)).toEqual([]);
  });
});
