import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { FakeBackend, eventData, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { CENTRE_BADGE_COLOR } from "../../app/theme";

/**
 * Стоян ← Георги + Мария ← Иван; Иван + Елена → Петър and Анна; Иван + Вера → Борис.
 * (Arrows point from parents to children.)
 */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const born = (year: number) => [eventData("birth", { kind: "plain", start: { year } })];
  const [stoyan, georgi, maria, ivan, elena, petar, anna, vera, boris] = backend.addPeople(
    personData("Стоян", "Петров", { sex: "male", events: born(1830) }),
    personData("Георги", "Петров", { sex: "male", events: born(1860) }),
    personData("Мария", "Петрова", { sex: "female", events: born(1865) }),
    personData("Иван", "Петров", { sex: "male", events: born(1890) }),
    personData("Елена", "Петрова", { sex: "female" }),
    personData("Петър", "Петров", { sex: "male", events: born(1925) }),
    personData("Анна", "Петрова", { sex: "female", events: born(1920) }),
    personData("Вера", "Иванова", { sex: "female" }),
    personData("Борис", "Петров", { sex: "male", events: born(1935) }),
  ) as number[];
  backend.addFamilies(
    familyData(stoyan as number, null, [georgi as number]),
    // The mother first: the chart still shows the father above.
    familyData(maria as number, georgi as number, [ivan as number]),
    familyData(ivan as number, elena as number, [petar as number, anna as number]),
    familyData(ivan as number, vera as number, [boris as number]),
  );
  const ids = { stoyan, georgi, maria, ivan, elena, petar, anna, vera, boris } as Record<
    string,
    number
  >;
  return { backend, ids };
}

const chart = (name: string) => screen.findByRole("region", { name });
const boxes = async (name: string) =>
  within(await chart(name))
    .getAllByRole("button")
    .map((box) => box.getAttribute("aria-label"));

describe("the ancestor chart", () => {
  it("shows the ancestors, as many generations as chosen", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/ancestors/${ids.ivan}`);

    await waitFor(async () =>
      expect(await boxes("Предци")).toEqual([
        "Иван Петров, р. 1890, в центъра",
        "Георги Петров, р. 1860",
        "Мария Петрова, р. 1865",
        "Стоян Петров, р. 1830",
      ]),
    );
    expect(backend.callsTo("ancestors").at(-1)).toEqual({ personId: ids.ivan, generations: 4 });

    await user.click(screen.getAllByLabelText("Поколения")[0] as HTMLElement);
    await user.click(await screen.findByRole("option", { name: "2" }));
    await waitFor(async () => expect(await boxes("Предци")).toHaveLength(3));
    // Георги has a father beyond the chart: his box says there is more.
    const georgi = within(await chart("Предци")).getByRole("button", { name: /Георги/ });
    expect(within(georgi).getByLabelText("Има още поколения")).toBeInTheDocument();
    expect(localStorage.getItem("dzhins.chart.ancestors.generations")).toBe("2");
  });

  it("selects with a click, centres with a double click and has the right-click menu", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/ancestors/${ids.ivan}`);

    const region = await chart("Предци");
    await user.click(await within(region).findByRole("button", { name: /Мария Петрова/ }));
    expect(await screen.findByRole("complementary", { name: "Мария Петрова" })).toBeInTheDocument();

    await user.dblClick(within(region).getByRole("button", { name: /Георги Петров/ }));
    await waitFor(async () =>
      expect(await boxes("Предци")).toEqual([
        "Георги Петров, р. 1860, в центъра",
        "Стоян Петров, р. 1830",
      ]),
    );

    fireEvent.contextMenu(
      within(await chart("Предци")).getByRole("button", { name: /Стоян Петров/ }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Добави баща" }));
    expect(await screen.findByRole("dialog", { name: "Нов роднина" })).toBeInTheDocument();
  });

  it("offers the centre button in the panel only for a person who is not in the centre", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/ancestors/${ids.ivan}`);

    const region = await chart("Предци");
    const ivanPanel = await screen.findByRole("complementary", { name: "Иван Петров" });
    expect(within(ivanPanel).getByRole("link", { name: "Профил" })).toBeInTheDocument();
    expect(within(ivanPanel).queryByRole("button", { name: "В центъра" })).not.toBeInTheDocument();

    await user.click(await within(region).findByRole("button", { name: /Мария Петрова/ }));
    const mariaPanel = await screen.findByRole("complementary", { name: "Мария Петрова" });
    expect(
      await within(mariaPanel).findByRole("button", { name: "В центъра" }),
    ).toBeInTheDocument();
  });

  it("zooms and fits without losing the boxes", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/ancestors/${ids.ivan}`);
    await waitFor(async () => expect(await boxes("Предци")).toHaveLength(4));

    await user.click(screen.getByRole("button", { name: "Увеличи" }));
    await user.click(screen.getByRole("button", { name: "Намали" }));
    await user.click(screen.getByRole("button", { name: "Побери в екрана" }));
    expect(await boxes("Предци")).toHaveLength(4);
  });
});

describe("the descendant chart", () => {
  it("shows the children of all couples with the partners in the box", async () => {
    const { ids } = openTree();
    renderApp(`/descendants/${ids.ivan}`);

    await waitFor(async () =>
      expect(await boxes("Потомци")).toEqual([
        "Иван Петров, р. 1890, в центъра",
        "Анна Петрова, р. 1920",
        "Петър Петров, р. 1925",
        "Борис Петров, р. 1935",
      ]),
    );
    const ivan = within(await chart("Потомци")).getByRole("button", { name: /Иван Петров/ });
    expect(within(ivan).getByText("⚭ Елена, Вера")).toBeInTheDocument();
  });

  it("starts with the person last in the centre of the family view", async () => {
    const { ids } = openTree();
    renderApp(`/family/${ids.georgi}`);
    await screen.findByRole("region", { name: "Семеен изглед" });

    renderApp("/descendants");
    await waitFor(async () => {
      const regions = screen.getAllByRole("region", { name: "Потомци" });
      const labels = within(regions.at(-1) as HTMLElement)
        .getAllByRole("button")
        .map((box) => box.getAttribute("aria-label"));
      expect(labels[0]).toBe("Георги Петров, р. 1860, в центъра");
    });
  });
});

describe("switching charts", () => {
  it("goes from the ancestors to the descendants of the same person", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/ancestors/${ids.georgi}`);
    await waitFor(async () => expect(await boxes("Предци")).toHaveLength(2));

    await user.click(screen.getByRole("link", { name: "Потомци" }));
    await waitFor(async () =>
      expect(await boxes("Потомци")).toEqual([
        "Георги Петров, р. 1860, в центъра",
        "Иван Петров, р. 1890",
        "Анна Петрова, р. 1920",
        "Петър Петров, р. 1925",
        "Борис Петров, р. 1935",
      ]),
    );
  });
});

describe("adding a child from a chart", () => {
  it("asks which couple when the person has several", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/descendants/${ids.ivan}`);

    fireEvent.contextMenu(
      within(await chart("Потомци")).getByRole("button", { name: /Иван Петров/ }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Добави дете" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нов роднина" }));
    expect(await dialog.findByText("За коя двойка на Иван Петров е детето?")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Вера Иванова" }));
    await user.type(await dialog.findByRole("textbox", { name: "Име" }), "Христо");
    expect(dialog.getByRole("textbox", { name: "Фамилия" })).toHaveValue("Петров");
    await user.click(dialog.getByRole("button", { name: "Добави" }));

    const vera = backend
      .couplesOf(ids.ivan as number)
      .find((family) => family.partner2 === ids.vera);
    await waitFor(() =>
      expect(backend.callsTo("add_relative").at(-1)).toMatchObject({
        relative: { kind: "child", familyId: vera?.id },
      }),
    );
  });
});

describe("the hourglass", () => {
  it("shows the ancestors and the descendants of the person together", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/hourglass/${ids.ivan}`);

    await waitFor(async () =>
      expect(await boxes("Пясъчен часовник")).toEqual([
        "Иван Петров, р. 1890, в центъра",
        "Анна Петрова, р. 1920",
        "Петър Петров, р. 1925",
        "Борис Петров, р. 1935",
        "Георги Петров, р. 1860",
        "Мария Петрова, р. 1865",
        "Стоян Петров, р. 1830",
      ]),
    );
    expect(backend.callsTo("ancestors").at(-1)).toEqual({ personId: ids.ivan, generations: 3 });
    expect(backend.callsTo("descendants").at(-1)).toEqual({ personId: ids.ivan, generations: 3 });
    const region = await chart("Пясъчен часовник");
    const ivan = within(region).getByRole("button", { name: /Иван Петров/ });
    expect(within(ivan).getByText("⚭ Елена, Вера")).toBeInTheDocument();

    // Two generations: Стоян is beyond, so Георги has the "more" mark.
    await user.click(screen.getByLabelText("Поколения", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "2" }));
    await waitFor(async () => expect(await boxes("Пясъчен часовник")).toHaveLength(6));
    const georgi = within(await chart("Пясъчен часовник")).getByRole("button", { name: /Георги/ });
    expect(within(georgi).getByLabelText("Има още поколения")).toBeInTheDocument();
    expect(localStorage.getItem("dzhins.chart.hourglass.generations")).toBe("2");
  });
});

describe("the fan chart", () => {
  it("shows the ancestors in rings and centres a person with a double click", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/fan/${ids.ivan}`);

    await waitFor(async () =>
      expect(await boxes("Ветрило")).toEqual([
        "Иван Петров, р. 1890, в центъра",
        "Георги Петров, р. 1860",
        "Стоян Петров, р. 1830",
        "Мария Петрова, р. 1865",
      ]),
    );
    expect(backend.callsTo("ancestors").at(-1)).toEqual({ personId: ids.ivan, generations: 5 });

    const region = await chart("Ветрило");
    await user.click(within(region).getByRole("button", { name: /Мария Петрова/ }));
    expect(await screen.findByRole("complementary", { name: "Мария Петрова" })).toBeInTheDocument();
    await user.dblClick(within(region).getByRole("button", { name: /Георги Петров/ }));
    await waitFor(async () =>
      expect(await boxes("Ветрило")).toEqual([
        "Георги Петров, р. 1860, в центъра",
        "Стоян Петров, р. 1830",
      ]),
    );

    fireEvent.contextMenu(
      within(await chart("Ветрило")).getByRole("button", { name: /Стоян Петров/ }),
    );
    expect(await screen.findByRole("menuitem", { name: "Добави баща" })).toBeInTheDocument();
  });

  it("is in the menu after the descendants", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/descendants/${ids.maria}`);
    await waitFor(async () => expect(await boxes("Потомци")).not.toHaveLength(0));
    await user.click(screen.getByRole("link", { name: "Ветрило" }));
    await waitFor(async () =>
      expect((await boxes("Ветрило"))[0]).toBe("Мария Петрова, р. 1865, в центъра"),
    );
    const links = screen.getAllByRole("link").map((link) => link.textContent);
    expect(links.indexOf("Пясъчен часовник")).toBe(links.indexOf("Потомци") + 1);
    expect(links.indexOf("Ветрило")).toBe(links.indexOf("Потомци") + 2);
  });
});

describe("the whole tree", () => {
  it("shows everyone connected to the person and nobody else", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    backend.addPeople(personData("Друг", "Човек", { sex: "male" }));
    renderApp(`/whole/${ids.petar}`);

    await waitFor(async () => expect(await boxes("Цялото дърво")).toHaveLength(9));
    const shown = await boxes("Цялото дърво");
    expect(shown).toContain("Стоян Петров, р. 1830");
    expect(shown).toContain("Вера Иванова");
    expect(shown).toContain("Борис Петров, р. 1935");
    expect(shown.some((label) => label?.includes("Друг"))).toBe(false);
    expect(backend.callsTo("whole_tree").at(-1)).toEqual({ personId: ids.petar });
    expect(screen.getByText("9 от 10 души в дървото")).toBeInTheDocument();
    // No number of generations: everyone is shown.
    expect(screen.queryByLabelText("Поколения", { selector: "input" })).toBeNull();

    // Partners are separate boxes, not a line in the box.
    const region = await chart("Цялото дърво");
    const ivan = within(region).getByRole("button", { name: /Иван Петров/ });
    expect(within(ivan).queryByText(/⚭/)).toBeNull();
    await user.click(within(region).getByRole("button", { name: /Мария Петрова/ }));
    expect(await screen.findByRole("complementary", { name: "Мария Петрова" })).toBeInTheDocument();

    // In the menu after the fan chart.
    const links = screen.getAllByRole("link").map((link) => link.textContent);
    expect(links.indexOf("Цялото дърво")).toBe(links.indexOf("Ветрило") + 1);
  });
});

describe("the person in the centre", () => {
  const central = (region: HTMLElement) => region.querySelectorAll("[data-central]");
  const selected = (region: HTMLElement) => region.querySelectorAll("[data-selected]");

  it.each([
    ["ancestors", "Предци"],
    ["descendants", "Потомци"],
    ["hourglass", "Пясъчен часовник"],
    ["whole", "Цялото дърво"],
    ["fan", "Ветрило"],
  ])("has its own mark in the chart %s, whoever is selected", async (path, name) => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/${path}/${ids.georgi}`);

    const region = await chart(name);
    const georgi = await within(region).findByRole("button", {
      name: "Георги Петров, р. 1860, в центъра",
    });
    // At the start the person in the centre is the selected one too.
    expect([...central(region)]).toEqual([georgi]);
    expect([...selected(region)]).toEqual([georgi]);
    expect(within(region).getAllByText("ЦЕНТЪР")).toHaveLength(1);
    const badge = within(region).getByText("ЦЕНТЪР").parentElement?.querySelector("rect");
    expect(badge?.getAttribute("style")).toContain(CENTRE_BADGE_COLOR);

    const other = within(region)
      .getAllByRole("button")
      .find((box) => box !== georgi) as HTMLElement;
    await user.click(other);
    expect([...central(region)]).toEqual([georgi]);
    expect([...selected(region)]).toEqual([other]);
    expect(within(region).getAllByText("ЦЕНТЪР")).toHaveLength(1);

    // The header names the centre, not the selected person.
    const label = screen.getByText("В центъра:");
    expect(label.parentElement).toHaveTextContent("В центъра:Георги Петров· р. 1860");
  });
});

describe("going to a person", () => {
  const goTo = async (user: ReturnType<typeof userEvent.setup>, typed: string, name: RegExp) => {
    await user.click(await screen.findByRole("textbox", { name: "Отиди на човек" }));
    await user.type(screen.getByRole("textbox", { name: "Отиди на човек" }), typed);
    await user.click(await screen.findByRole("option", { name }));
  };
  const transform = (region: HTMLElement) =>
    region.querySelector(":scope > g")?.getAttribute("transform") ?? "";
  const scale = (region: HTMLElement) => /scale\((.+)\)/.exec(transform(region))?.[1];
  const blinking = (region: HTMLElement, id: number | undefined) =>
    region.querySelectorAll(`[data-blink="${id}"]`);

  it("moves the whole tree to him without a new layout; he is selected and blinks", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/whole/${ids.petar}`);
    await waitFor(async () => expect(await boxes("Цялото дърво")).toHaveLength(9));
    const region = await chart("Цялото дърво");
    const before = { transform: transform(region), scale: scale(region) };
    const order = await boxes("Цялото дърво");
    const calls = backend.callsTo("whole_tree").length;

    await goTo(user, "stoyan", /Стоян Петров/);

    await waitFor(() => expect(blinking(region, ids.stoyan)).toHaveLength(1));
    expect(transform(region)).not.toBe(before.transform);
    expect(scale(region)).toBe(before.scale);
    // The same chart around the same person, only moved.
    expect(await chart("Цялото дърво")).toBe(region);
    expect(await boxes("Цялото дърво")).toEqual(order);
    expect(backend.callsTo("whole_tree")).toHaveLength(calls);
    expect(within(region).getByRole("button", { name: /Петър Петров/ })).toHaveAttribute(
      "data-central",
    );
    expect(within(region).getByRole("button", { name: /Стоян Петров/ })).toHaveAttribute(
      "data-selected",
    );
    expect(await screen.findByRole("complementary", { name: "Стоян Петров" })).toBeInTheDocument();
  });

  it("stops blinking after a while", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/whole/${ids.petar}`);
    const region = await chart("Цялото дърво");
    await goTo(user, "stoyan", /Стоян Петров/);
    await waitFor(() => expect(blinking(region, ids.stoyan)).toHaveLength(1));
    await waitFor(() => expect(blinking(region, ids.stoyan)).toHaveLength(0), { timeout: 4000 });
  });

  it("centres a person who is not in the chart", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/ancestors/${ids.ivan}`);
    await waitFor(async () => expect(await boxes("Предци")).toHaveLength(4));

    await goTo(user, "boris", /Борис Петров/);
    await waitFor(async () =>
      expect((await boxes("Предци"))[0]).toBe("Борис Петров, р. 1935, в центъра"),
    );
  });

  it("opens the whole tree around a person in a separate branch", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    const [other] = backend.addPeople(personData("Друг", "Човек", { sex: "male" }));
    renderApp(`/whole/${ids.petar}`);
    await waitFor(async () => expect(await boxes("Цялото дърво")).toHaveLength(9));

    await goTo(user, "drug", /Друг Човек/);
    await waitFor(async () =>
      expect(await boxes("Цялото дърво")).toEqual(["Друг Човек, в центъра"]),
    );
    expect(backend.callsTo("whole_tree").at(-1)).toEqual({ personId: other });
  });

  it("blinks every place of a person drawn twice in the fan", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    // Петър and Борис are half-brothers; their children Нина and Коста have Даря.
    const [nina, kosta, darya] = backend.addPeople(
      personData("Нина", "Петрова", { sex: "female" }),
      personData("Коста", "Петров", { sex: "male" }),
      personData("Даря", "Петрова", { sex: "female" }),
    ) as number[];
    backend.addFamilies(
      familyData(ids.petar as number, null, [nina as number]),
      familyData(ids.boris as number, null, [kosta as number]),
      familyData(kosta as number, nina as number, [darya as number]),
    );
    renderApp(`/fan/${darya}`);
    const region = await chart("Ветрило");
    expect(within(region).getAllByRole("button", { name: /Иван Петров/ })).toHaveLength(2);

    await goTo(user, "ivan petrov", /Иван Петров/);
    await waitFor(() => expect(blinking(region, ids.ivan)).toHaveLength(2));
    expect(region.querySelectorAll("[data-selected]")).toHaveLength(2);
    expect(within(region).getByRole("button", { name: /Даря/ })).toHaveAttribute("data-central");
  });
});

describe("the direction of a chart", () => {
  const field = () => screen.findByLabelText("Най-старите", { selector: "input" });
  const choose = async (user: ReturnType<typeof userEvent.setup>, side: string) => {
    await user.click(await field());
    await user.click(await screen.findByRole("option", { name: side }));
  };
  const place = (region: HTMLElement, name: RegExp) => {
    const box = within(region).getByRole("button", { name });
    const [, x, y] = /translate\((.+),(.+)\)/.exec(box.getAttribute("transform") ?? "") ?? [];
    return { x: Number(x), y: Number(y) };
  };
  const blinking = (region: HTMLElement, id: number | undefined) =>
    region.querySelectorAll(`[data-blink="${id}"]`);

  it.each([
    ["ancestors", "Предци", "вдясно"],
    ["descendants", "Потомци", "горе"],
    ["hourglass", "Пясъчен часовник", "горе"],
    ["whole", "Цялото дърво", "горе"],
  ])("can be chosen in the chart %s and is remembered", async (path, name, side) => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    const page = renderApp(`/${path}/${ids.georgi}`);
    const region = await chart(name);
    await within(region).findByRole("button", { name: /Георги/ });
    expect(await field()).toHaveValue(side);
    // Стоян is Георги's father and Иван his son.
    const [parent, child] = path === "descendants" ? [/Георги/, /Иван/] : [/Стоян/, /Георги/];
    const calls = () =>
      ["ancestors", "descendants", "whole_tree"].map((command) => backend.callsTo(command).length);
    const before = calls();
    await user.click(within(region).getByRole("button", { name: child }));

    await choose(user, "вляво");
    await waitFor(() => expect(place(region, parent).x + 220).toBeLessThan(place(region, child).x));
    await choose(user, "долу");
    await waitFor(() =>
      expect(place(region, parent).y).toBeGreaterThan(place(region, child).y + 72),
    );
    // The same chart, laid out again: nothing is loaded and the selected person stays.
    expect(calls()).toEqual(before);
    expect(within(region).getByRole("button", { name: child })).toHaveAttribute("data-selected");
    expect(localStorage.getItem(`dzhins.chart.${path}.direction`)).toBe('"bottom"');

    page.unmount();
    renderApp(`/${path}/${ids.georgi}`);
    const again = await chart(name);
    expect(await field()).toHaveValue("долу");
    expect(place(again, parent).y).toBeGreaterThan(place(again, child).y + 72);
  });

  it("is kept for each chart; the fan has none", async () => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/hourglass/${ids.ivan}`);
    await choose(user, "вляво");
    await user.click(screen.getByRole("link", { name: "Потомци" }));
    await chart("Потомци");
    expect(await field()).toHaveValue("горе");
    await user.click(screen.getByRole("link", { name: "Ветрило" }));
    await chart("Ветрило");
    expect(screen.queryByLabelText("Най-старите", { selector: "input" })).toBeNull();
    await user.click(screen.getByRole("link", { name: "Пясъчен часовник" }));
    await chart("Пясъчен часовник");
    expect(await field()).toHaveValue("вляво");
  });

  it("is the default one when the stored value is damaged", async () => {
    localStorage.setItem("dzhins.chart.ancestors.direction", '"up"');
    const { ids } = openTree();
    renderApp(`/ancestors/${ids.ivan}`);
    expect(await field()).toHaveValue("вдясно");
  });

  it.each(["горе", "долу", "вляво", "вдясно"])(
    "goes to a person with the oldest at %s, from the chart and from the search",
    async (side) => {
      const user = userEvent.setup();
      const { ids } = openTree();
      renderApp(`/whole/${ids.petar}`);
      const region = await chart("Цялото дърво");
      await choose(user, side);
      // The test window counts as 1 × 1: the middle of the person comes to 0.5, 0.5.
      const inTheMiddle = (name: RegExp) => {
        const transform = region.querySelector(":scope > g")?.getAttribute("transform") ?? "";
        const [, x, y, k] = /translate\((.+),(.+)\) scale\((.+)\)/.exec(transform) ?? [];
        const box = place(region, name);
        expect(Number(x)).toBeCloseTo(0.5 - (box.x + 110) * Number(k));
        expect(Number(y)).toBeCloseTo(0.5 - (box.y + 36) * Number(k));
      };

      await user.click(await screen.findByRole("textbox", { name: "Отиди на човек" }));
      await user.type(screen.getByRole("textbox", { name: "Отиди на човек" }), "stoyan");
      await user.click(await screen.findByRole("option", { name: /Стоян Петров/ }));
      await waitFor(() => expect(blinking(region, ids.stoyan)).toHaveLength(1));
      inTheMiddle(/Стоян/);

      await user.keyboard("{Control>}k{/Control}");
      await user.type(await screen.findByRole("textbox", { name: "Търси човек по име…" }), "boris");
      await screen.findByRole("button", { name: /^В дървото: Борис Петров/ });
      await user.keyboard("{Shift>}{Enter}{/Shift}");
      await waitFor(() => expect(blinking(region, ids.boris)).toHaveLength(1));
      inTheMiddle(/Борис/);
    },
  );
});

describe("choosing people in a chart", () => {
  it.each([
    ["Предци", "ancestors"],
    ["Ветрило", "fan"],
  ])("chooses with Ctrl in „%s“ and leaves the panel as it is", async (title, path) => {
    const user = userEvent.setup();
    const { ids } = openTree();
    renderApp(`/${path}/${ids.ivan}`);
    const region = await chart(title);
    const box = (name: RegExp) => within(region).findByRole("button", { name });
    const panel = () => screen.findByRole("complementary", { name: "Иван Петров" });
    const marks = () => region.querySelectorAll("[data-chosen-mark]").length;
    await panel();

    await user.keyboard("{Control>}");
    await user.click(await box(/Мария Петрова/));
    await user.keyboard("{/Control}");
    expect(await box(/Мария Петрова, р\. 1865, сред избраните$/)).toBeInTheDocument();
    expect(marks()).toBe(1);
    expect(screen.getByText("Избран: 1 човек")).toBeInTheDocument();
    expect(await panel()).toBeInTheDocument();

    // A double click chooses and takes out again, and does not move the centre.
    await user.keyboard("{Control>}");
    await user.dblClick(await box(/Георги Петров/));
    await user.keyboard("{/Control}");
    expect(await box(/Иван Петров.*в центъра$/)).toBeInTheDocument();
    expect(marks()).toBe(1);

    (await box(/Георги Петров/)).focus();
    await user.keyboard("{Control>} {/Control}");
    expect(await box(/Георги Петров, р\. 1860, сред избраните$/)).toBeInTheDocument();
    expect(await panel()).toBeInTheDocument();

    // A plain click still selects, and chooses nobody.
    await user.click(await box(/Мария Петрова/));
    expect(await screen.findByRole("complementary", { name: "Мария Петрова" })).toBeInTheDocument();
    expect(marks()).toBe(2);
  });
});
