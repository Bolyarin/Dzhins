import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { FakeBackend, eventData, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { DEFAULT_BOX_SETTINGS, parseBoxSettings } from "./boxSettings";
import { CENTRE_BADGE_COLOR } from "../../app/theme";

/**
 * Георги and Мария with two children, Иван and Петър; Иван married Елена and they have
 * Стоян; Иван also had Анна with Вера.
 */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const born = (year: number) => [eventData("birth", { kind: "plain", start: { year } })];
  const [georgi, maria, ivan, petar, elena, stoyan, vera, anna] = backend.addPeople(
    personData("Георги", "Петров", { sex: "male", events: born(1860) }),
    personData("Мария", "Петрова", { sex: "female", events: born(1865) }),
    personData("Иван", "Петров", {
      sex: "male",
      events: [...born(1890), eventData("death", { kind: "plain", start: { year: 1950 } })],
    }),
    personData("Петър", "Петров", { sex: "male", events: born(1893) }),
    personData("Елена", "Петрова", { sex: "female", events: born(1895) }),
    personData("Стоян", "Петров", { sex: "male", events: born(1920) }),
    personData("Вера", "Иванова", { sex: "female" }),
    personData("Анна", "Петрова", { sex: "female", events: born(1930) }),
  ) as number[];
  const [, firstCouple] = backend.addFamilies(
    familyData(georgi as number, maria as number, [ivan as number, petar as number]),
    familyData(ivan as number, elena as number, [stoyan as number], {
      kind: "marriage",
      events: [eventData("church_marriage", { kind: "plain", start: { year: 1919 } })],
    }),
    familyData(ivan as number, vera as number, [anna as number]),
  ) as number[];
  return {
    backend,
    ids: { georgi, maria, ivan, petar, elena, stoyan, vera, anna } as Record<string, number>,
    firstCouple: firstCouple as number,
  };
}

const chart = () => screen.findByRole("region", { name: "Семеен изглед" });
const group = async (name: string) => within(within(await chart()).getByRole("group", { name }));
const boxNames = async (name: string) =>
  (await group(name))
    .queryAllByRole("button", { pressed: false })
    .concat((await group(name)).queryAllByRole("button", { pressed: true }))
    .map((box) => box.getAttribute("aria-label"))
    .filter((label): label is string => label !== null)
    .sort();

describe("the family view", () => {
  it("shows the parents, the person with a partner and their children", async () => {
    const { ids } = openTree();
    renderApp(`/family/${ids.ivan}`);

    expect(await boxNames("Родители")).toEqual([
      "Георги Петров, р. 1860",
      "Мария Петрова, р. 1865",
    ]);
    expect(await boxNames("Двойка")).toEqual([
      "Елена Петрова, р. 1895",
      "Иван Петров, 1890–1950, в центъра",
    ]);
    expect(await boxNames("Деца")).toEqual(["Стоян Петров, р. 1920"]);
    expect(within(await chart()).getByText("брак · 1919")).toBeInTheDocument();
    // Иван died: his box has the cross.
    const ivan = (await group("Двойка")).getByRole("button", { name: /Иван Петров, 1890–1950/ });
    expect(within(ivan).getByText("†")).toBeInTheDocument();
  });

  it("switches between couples", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/family/${ids.ivan}`);

    const switcher = await screen.findByRole("radiogroup", { name: "Двойки" });
    await user.click(within(switcher).getByRole("radio", { name: "Вера Иванова" }));
    await waitFor(async () => expect(await boxNames("Деца")).toEqual(["Анна Петрова, р. 1930"]));
  });

  it("selects with a click, shows the panel with siblings, and centres with a double click", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/family/${ids.ivan}`);

    const panel = await screen.findByRole("complementary", { name: "Иван Петров" });
    expect(await within(panel).findByText("Петър Петров")).toBeInTheDocument();

    await user.click((await group("Родители")).getByRole("button", { name: /Георги Петров/ }));
    expect(await screen.findByRole("complementary", { name: "Георги Петров" })).toBeInTheDocument();

    await user.dblClick((await group("Деца")).getByRole("button", { name: /Стоян Петров/ }));
    await waitFor(async () =>
      expect(await boxNames("Родители")).toEqual([
        "Елена Петрова, р. 1895",
        "Иван Петров, 1890–1950",
      ]),
    );
    expect(await boxNames("Деца")).toEqual([]);
    expect((await group("Деца")).getByRole("button", { name: "Добави дете" })).toBeInTheDocument();
  });

  it("marks the person in the centre apart from the selected one", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/family/${ids.ivan}`);

    const ivan = (await group("Двойка")).getByRole("button", { name: /Иван Петров/ });
    const georgi = (await group("Родители")).getByRole("button", { name: /Георги Петров/ });
    const header = () => screen.getByText("В центъра:").parentElement;
    expect(ivan).toHaveAttribute("data-central");
    expect(ivan).toHaveAttribute("data-selected");
    expect(within(ivan).getByText("Център")).toBeInTheDocument();
    await waitFor(() => expect(header()).toHaveTextContent("В центъра:Иван Петров· 1890–1950"));
    const badge = within(ivan).getByText("Център").closest(".mantine-Badge-root");
    expect(badge?.getAttribute("style")).toContain(CENTRE_BADGE_COLOR);

    // A click moves only the selection.
    await user.click(georgi);
    expect(georgi).toHaveAttribute("data-selected");
    expect(georgi).not.toHaveAttribute("data-central");
    expect(within(georgi).queryByText("Център")).toBeNull();
    expect(ivan).toHaveAttribute("data-central");
    expect(ivan).not.toHaveAttribute("data-selected");
    expect(within(ivan).getByText("Център")).toBeInTheDocument();
    expect(header()).toHaveTextContent("Иван Петров");

    await user.dblClick(georgi);
    await waitFor(() => expect(header()).toHaveTextContent("Георги Петров"));
    expect(
      await screen.findByRole("button", { name: "Георги Петров, р. 1860, в центъра" }),
    ).toHaveAttribute("data-central");
  });

  it("offers the centre button in the panel only for a person who is not in the centre", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/family/${ids.ivan}`);

    const ivanPanel = await screen.findByRole("complementary", { name: "Иван Петров" });
    expect(within(ivanPanel).getByRole("link", { name: "Профил" })).toBeInTheDocument();
    expect(within(ivanPanel).queryByRole("button", { name: "В центъра" })).not.toBeInTheDocument();

    await user.click((await group("Родители")).getByRole("button", { name: /Георги Петров/ }));
    const georgiPanel = await screen.findByRole("complementary", { name: "Георги Петров" });
    await user.click(await within(georgiPanel).findByRole("button", { name: "В центъра" }));
    await waitFor(async () =>
      expect(
        within(await screen.findByRole("complementary")).queryByRole("button", {
          name: "В центъра",
        }),
      ).not.toBeInTheDocument(),
    );
  });

  it("starts from the main person, chosen from the right-click menu", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/family/${ids.stoyan}`);

    const stoyan = (await group("Двойка")).getByRole("button", { name: /Стоян Петров/ });
    fireEvent.contextMenu(stoyan, { clientX: 100, clientY: 100 });
    await user.click(await screen.findByRole("menuitem", { name: "Направи основен човек" }));
    await waitFor(() => expect(backend.mainPerson).toBe(ids.stoyan));
    expect(
      screen.getByRole("button", { name: "Отмени: основен човек Стоян Петров" }),
    ).toBeInTheDocument();

    // A new session without an address starts from the main person.
    sessionStorage.clear();
    renderApp("/family");
    await waitFor(async () => {
      const couples = screen.getAllByRole("group", { name: "Двойка" });
      expect(
        within(couples.at(-1) as HTMLElement).getByRole("button", { name: /Стоян Петров/ }),
      ).toBeInTheDocument();
    });
  });

  it("adds a father from the menu and a partner into a couple's empty place", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    const [ivan, child] = backend.addPeople(
      personData("Иван", "Петров", { sex: "male" }),
      personData("Петър", "Петров", { sex: "male" }),
    ) as [number, number];
    const [couple] = backend.addFamilies(familyData(ivan, null, [child])) as [number];
    renderApp(`/family/${ivan}`);

    // The couple has no partner: the empty place fills it.
    await user.click((await group("Двойка")).getByRole("button", { name: "Добави партньор" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нов роднина" }));
    await user.type(dialog.getByRole("textbox", { name: "Име" }), "Елена");
    await user.click(dialog.getByRole("button", { name: "Добави" }));
    await waitFor(() =>
      expect(backend.callsTo("add_relative").at(-1)).toMatchObject({
        relative: { kind: "partner", familyId: couple },
      }),
    );
    await waitFor(async () =>
      expect(await boxNames("Двойка")).toEqual(["Елена Петрова", "Иван Петров, в центъра"]),
    );
    expect(await boxNames("Деца")).toEqual(["Петър Петров"]);

    // A father from the right-click menu.
    fireEvent.contextMenu((await group("Двойка")).getByRole("button", { name: /Иван Петров/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Добави баща" }));
    const fatherDialog = within(await screen.findByRole("dialog", { name: "Нов роднина" }));
    await user.type(fatherDialog.getByRole("textbox", { name: "Име" }), "Георги");
    await user.click(fatherDialog.getByRole("button", { name: "Добави" }));
    await waitFor(async () => expect(await boxNames("Родители")).toEqual(["Георги Петров"]));
    expect((await group("Родители")).getByRole("button", { name: "Добави майка" })).toBeVisible();
  });

  it("goes to a person found by name, in Latin letters too", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/family/${ids.ivan}`);
    await chart();

    await user.click(screen.getByRole("textbox", { name: "Отиди на човек" }));
    await user.type(screen.getByRole("textbox", { name: "Отиди на човек" }), "vera");
    await user.click(await screen.findByRole("option", { name: /Вера Иванова/ }));
    await waitFor(async () =>
      expect(await boxNames("Двойка")).toEqual([
        "Вера Иванова, в центъра",
        "Иван Петров, 1890–1950",
      ]),
    );
  });

  it("offers to add the first person in an empty tree", async () => {
    new FakeBackend([treeItem("Празно", { isOpen: true })]).install();
    renderApp("/family");
    expect(await screen.findByText("В дървото още няма хора.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Добави първия човек" })).toBeInTheDocument();
    expect(screen.queryByText("В центъра:")).toBeNull();
  });

  it("the profile leads to the family view", async () => {
    const { ids } = openTree();
    renderApp(`/people/${ids.petar}`);
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("link", { name: "Семеен изглед" })
          .map((link) => link.getAttribute("href")),
      ).toContain(`/family/${ids.petar}`),
    );
  });
});

describe("person box settings", () => {
  it("hide the years and the photo, and keep valid colours only", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp("/settings");

    await user.click(await screen.findByRole("checkbox", { name: "Години" }));
    expect(JSON.parse(localStorage.getItem("dzhins.personBox") ?? "{}")).toMatchObject({
      years: false,
    });
    renderApp(`/family/${ids.ivan}`);
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /Иван Петров, 1890–1950/ })[0],
      ).not.toHaveTextContent("1890–1950"),
    );

    expect(parseBoxSettings({ years: false, colors: { male: "#123ABC", female: "red" } })).toEqual({
      ...DEFAULT_BOX_SETTINGS,
      years: false,
      colors: { ...DEFAULT_BOX_SETTINGS.colors, male: "#123abc" },
    });
    expect(parseBoxSettings("nonsense")).toBeUndefined();
  });
});
