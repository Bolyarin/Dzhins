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

  it("shows the birth in the panel as the profile does, with the time and the registration", async () => {
    const march = (day: number) => ({
      kind: "plain" as const,
      start: { year: 1890, month: 3, day },
    });
    const backend = new FakeBackend([treeItem("Петрови", { isOpen: true })]).install();
    const birth = eventData("birth", march(5));
    const [ivan, petar] = backend.addPeople(
      personData("Иван", "Петров", {
        events: [{ ...birth, time: "14:30", registered: march(9) }],
      }),
      personData("Петър", "Петров", {
        events: [{ ...birth, date: null, registered: march(9) }],
      }),
    ) as number[];

    const { unmount } = renderApp(`/family/${ivan}`);
    const panel = await screen.findByRole("complementary", { name: "Иван Петров" });
    expect(panel).toHaveTextContent(/Раждане: 5 март 1890.*, 14:30 \(записан 9 март 1890/);
    unmount();

    // Only the registration is known.
    renderApp(`/family/${petar}`);
    const other = await screen.findByRole("complementary", { name: "Петър Петров" });
    expect(other).toHaveTextContent(/Раждане: записан 9 март 1890/);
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

  it("shows a person who is on the screen without centring him", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/family/${ids.ivan}`);
    await chart();

    await user.click(screen.getByRole("textbox", { name: "Отиди на човек" }));
    await user.type(screen.getByRole("textbox", { name: "Отиди на човек" }), "stoyan");
    await user.click(await screen.findByRole("option", { name: /Стоян Петров/ }));

    const stoyan = (await group("Деца")).getByRole("button", { name: /Стоян Петров/ });
    await waitFor(() => expect(stoyan.querySelector("[data-blink]")).toBeInTheDocument());
    expect(stoyan).toHaveAttribute("data-selected");
    expect((await group("Двойка")).getByRole("button", { name: /Иван Петров/ })).toHaveAttribute(
      "data-central",
    );
    expect(await screen.findByRole("complementary", { name: "Стоян Петров" })).toBeInTheDocument();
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

describe("the siblings in the family view", () => {
  const OLDER = "По-големи братя и сестри";
  const YOUNGER = "По-малки братя и сестри";
  const toggle = () => screen.findByRole("checkbox", { name: "Братя и сестри" });
  /** The labels of the boxes of a group, in the order of the page. */
  const labels = async (name: string) =>
    (await group(name)).getAllByRole("button").map((box) => box.getAttribute("aria-label"));

  /** Иван (1890, or undated) with Мария and Петър, a half-sister Анна and, if asked, Тодор. */
  function openSiblings({ ivanBorn = true, undated = false } = {}) {
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    const born = (year: number) => [eventData("birth", { kind: "plain", start: { year } })];
    const [georgi, elena, vera, ivan, petar, maria, anna, todor] = backend.addPeople(
      personData("Георги", "Петров", { sex: "male" }),
      personData("Елена", "Петрова", { sex: "female" }),
      personData("Вера", "Иванова", { sex: "female" }),
      personData("Иван", "Петров", { sex: "male", events: ivanBorn ? born(1890) : [] }),
      personData("Петър", "Петров", { sex: "male", events: born(1893) }),
      personData("Мария", "Петрова", { sex: "female", events: born(1887) }),
      personData("Анна", "Петрова", { sex: "female", events: born(1899) }),
      personData("Тодор", "Петров", { sex: "male" }),
    ) as number[];
    const full = [ivan, petar, maria, ...(undated ? [todor] : [])] as number[];
    backend.addFamilies(
      familyData(georgi as number, elena as number, full),
      familyData(georgi as number, vera as number, [anna as number]),
    );
    return { ivan: ivan as number, petar: petar as number };
  }

  it("shows 2 full and 1 half-sibling by birth around the couple, and hides them", async () => {
    const user = userEvent.setup();
    const { ivan } = openSiblings();
    const { unmount } = renderApp(`/family/${ivan}`);

    expect(await labels(OLDER)).toEqual(["Мария Петрова, р. 1887"]);
    expect(await labels(YOUNGER)).toEqual([
      "Петър Петров, р. 1893",
      "Анна Петрова, р. 1899, полусестра",
    ]);
    const boxes = (await chart()).querySelectorAll("[data-small]");
    expect(boxes).toHaveLength(3);
    // Only the half-sister has the mark.
    expect(
      [...boxes].map((box) => within(box as HTMLElement).queryAllByText("полу").length),
    ).toEqual([0, 0, 1]);
    const couple = within(await chart()).getByRole("group", { name: "Двойка" });
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(boxes[0] as Element, couple)).toBe(true);
    expect(follows(couple, boxes[1] as Element)).toBe(true);

    expect(await toggle()).toBeChecked();
    await user.click(await toggle());
    expect((await chart()).querySelectorAll("[data-small]")).toHaveLength(0);
    expect(within(await chart()).queryByRole("group", { name: OLDER })).toBeNull();

    // The choice is kept when the app starts again.
    unmount();
    renderApp(`/family/${ivan}`);
    await chart();
    expect(await toggle()).not.toBeChecked();
    expect((await chart()).querySelectorAll("[data-small]")).toHaveLength(0);
  });

  it("selects, opens the menu and centres like the other boxes", async () => {
    const user = userEvent.setup();
    const { ivan } = openSiblings();
    renderApp(`/family/${ivan}`);
    const petar = async () => (await group(YOUNGER)).getByRole("button", { name: /Петър/ });

    await user.click(await petar());
    expect(await petar()).toHaveAttribute("data-selected");
    expect(await screen.findByRole("complementary", { name: "Петър Петров" })).toBeInTheDocument();

    // Hiding the selected sibling selects the person in the centre again.
    await user.click(await toggle());
    expect(await screen.findByRole("complementary", { name: "Иван Петров" })).toBeInTheDocument();
    await user.click(await toggle());

    fireEvent.contextMenu(await petar(), { clientX: 100, clientY: 100 });
    expect(await screen.findByRole("menuitem", { name: "Добави дете" })).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.dblClick(await petar());
    await waitFor(async () =>
      expect(await boxNames("Двойка")).toEqual(["Петър Петров, р. 1893, в центъра"]),
    );
    expect(await labels(OLDER)).toEqual(["Мария Петрова, р. 1887", "Иван Петров, р. 1890"]);
  });

  it("puts an undated sibling last on the right", async () => {
    const { ivan } = openSiblings({ undated: true });
    renderApp(`/family/${ivan}`);
    expect(await labels("По-малки и без дата на раждане")).toEqual([
      "Петър Петров, р. 1893",
      "Анна Петрова, р. 1899, полусестра",
      "Тодор Петров, без дата",
    ]);
    expect(await labels(OLDER)).toEqual(["Мария Петрова, р. 1887"]);
  });

  it("puts all siblings on the right when the person has no birth date", async () => {
    const { ivan } = openSiblings({ ivanBorn: false });
    renderApp(`/family/${ivan}`);
    expect(await labels("Братя и сестри")).toEqual([
      "Мария Петрова, р. 1887",
      "Петър Петров, р. 1893",
      "Анна Петрова, р. 1899, полусестра",
    ]);
    expect(within(await chart()).queryByRole("group", { name: OLDER })).toBeNull();
  });

  it("keeps the checkbox without siblings, but not in an empty tree", async () => {
    const { ids } = openTree();
    const { unmount } = renderApp(`/family/${ids.georgi}`);
    await chart();
    expect(await toggle()).toBeInTheDocument();
    expect((await chart()).querySelectorAll("[data-small]")).toHaveLength(0);
    unmount();

    sessionStorage.clear();
    new FakeBackend([treeItem("Празно", { isOpen: true })]).install();
    renderApp("/family");
    await screen.findByText("В дървото още няма хора.");
    expect(screen.queryByRole("checkbox", { name: "Братя и сестри" })).toBeNull();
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

describe("choosing people in the family view", () => {
  it("chooses with Ctrl+click and Ctrl+Space and leaves the panel as it is", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/family/${ids.ivan}`);
    const box = async (name: RegExp) => within(await chart()).findByRole("button", { name });
    const panel = () => screen.findByRole("complementary", { name: "Иван Петров" });
    await panel();

    await user.keyboard("{Control>}");
    await user.click(await box(/Мария Петрова/));
    await user.keyboard("{/Control}");
    expect(await box(/Мария Петрова, р\. 1865, сред избраните$/)).toBeInTheDocument();
    expect(await panel()).toBeInTheDocument();

    // Once: the click of the button does not follow.
    (await box(/Георги Петров/)).focus();
    await user.keyboard("{Control>} {/Control}");
    expect(await box(/Георги Петров, р\. 1860, сред избраните$/)).toBeInTheDocument();
    expect(screen.getByText("Избрани: 2 души")).toBeInTheDocument();
    expect(await panel()).toBeInTheDocument();

    await user.keyboard("{Control>}");
    await user.dblClick(await box(/Стоян Петров/));
    await user.keyboard("{/Control}");
    expect(await box(/Иван Петров.*в центъра$/)).toBeInTheDocument();
    expect(screen.getByText("Избрани: 2 души")).toBeInTheDocument();

    // The chosen people are the same in the list.
    await user.click(screen.getByRole("link", { name: "Хора" }));
    expect(await screen.findByRole("checkbox", { name: "Избери Мария Петрова" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Избери Стоян Петров" })).not.toBeChecked();
  });
});
