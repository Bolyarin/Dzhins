import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  FakeBackend,
  eventData,
  familyData,
  personData,
  placeData,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

/**
 * България > Пловдив > (Баня, Асеновград "Станимака"), and Иван born in Баня in 1890.
 */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [bulgaria] = backend.addPlaces(placeData("България", "country")) as [number];
  const [plovdiv] = backend.addPlaces(placeData("Пловдив", "province", bulgaria)) as [number];
  const [banya, asenovgrad] = backend.addPlaces(
    placeData("Баня", "village", plovdiv),
    placeData("Асеновград", "town", plovdiv, {
      otherNames: [{ id: null, name: "Станимака", date: null, note: "" }],
    }),
  ) as [number, number];
  backend.addPeople(
    personData("Иван", "Петров", {
      events: [eventData("birth", { kind: "plain", start: { year: 1890 } }, { id: banya })],
    }),
  );
  return { backend, bulgaria, plovdiv, banya, asenovgrad };
}

/**
 * The dialog with this name, once it can be seen: it is in the page before its opening
 * transition starts, still transparent, so `toBeVisible` would fail on what it holds.
 */
async function findDialog(name: string) {
  const dialog = await screen.findByRole("dialog", { name });
  await waitFor(() => expect(dialog).toBeVisible());
  return within(dialog);
}

/** Clicks a place in the hierarchy; returns the view with its events. */
async function viewPlace(name: string, title: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name }));
  return findDialog(title);
}

/** Clicks a place and then "Редактирай"; returns the form. */
async function openPlace(name: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name }));
  await user.click(await screen.findByRole("button", { name: "Редактирай" }));
  return findDialog("Редакция на място");
}

async function expandPlovdiv() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Покажи местата в „Пловдив“" }));
}

/** България > София (5 events) > Света Неделя (2 events), and Варна (1 event) in България. */
function openTreeWithTotals() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [bulgaria] = backend.addPlaces(placeData("България", "country")) as [number];
  const [sofia, varna] = backend.addPlaces(
    placeData("София", "town", bulgaria),
    placeData("Варна", "town", bulgaria),
  ) as [number, number];
  const [church] = backend.addPlaces(placeData("Света Неделя", "other", sofia)) as [number];
  const born = (id: number, count: number) =>
    Array.from({ length: count }, () =>
      personData("Иван", "Петров", {
        events: [eventData("birth", { kind: "plain", start: { year: 1890 } }, { id })],
      }),
    );
  backend.addPeople(...born(sofia, 5), ...born(church, 2), ...born(varna, 1));
}

/** The names of the visible places with their counts, from top to bottom. */
const visibleCounts = () =>
  screen.getAllByRole("treeitem").map((item) => {
    // The first count in the item could be of a place inside it, so look only in its own row.
    const row = item.firstElementChild as HTMLElement;
    return [
      item.getAttribute("aria-label"),
      within(row).queryByText(/събити[ея]$/)?.textContent ?? null,
    ];
  });

/** България > София > Света Неделя, with events of Иван, Мария and the two as a couple. */
function openTreeWithEvents() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [bulgaria] = backend.addPlaces(placeData("България", "country")) as [number];
  const [sofia] = backend.addPlaces(placeData("София", "town", bulgaria)) as [number];
  const [church] = backend.addPlaces(placeData("Света Неделя", "other", sofia)) as [number];
  const inYear = (year: number) => ({ kind: "plain", start: { year } }) as const;
  const [ivan, maria] = backend.addPeople(
    personData("Иван", "Петров", {
      events: [
        eventData("residence", null, { id: sofia }),
        eventData("death", inYear(1960), { id: sofia }),
        eventData("birth", inYear(1890), { id: sofia }),
      ],
    }),
    personData("Мария", "Петрова", {
      events: [eventData("baptism", inYear(1895), { id: church })],
    }),
  ) as [number, number];
  backend.addFamilies(
    familyData(ivan, maria, [], {
      events: [{ ...eventData("civil_marriage", inYear(1915), { id: church }), bothRites: true }],
    }),
  );
  return { backend, bulgaria, sofia, church, ivan, maria };
}

const rowTexts = (dialog: Awaited<ReturnType<typeof viewPlace>>) =>
  dialog
    .getAllByRole("listitem")
    .map((item) => [...item.children].map((line) => line.textContent).join(" | "));

describe("events of a place", () => {
  it("lists the events in the place and in the places inside it, by date", async () => {
    openTreeWithEvents();
    renderApp("/places");

    const dialog = await viewPlace("София", "София, България");
    expect(await dialog.findByText("5 събития: 3 тук, 2 в местата в него")).toBeVisible();
    expect(dialog.getByText("град")).toBeVisible();
    expect(dialog.getByRole("list", { name: "Събития в „София“" })).toBeVisible();
    expect(rowTexts(dialog)).toEqual([
      "Иван Петров | Раждане · 1890",
      "Мария Петрова | Кръщене · 1895 · Света Неделя",
      "Иван Петров и Мария Петрова | Граждански и църковен брак · 1915 · Света Неделя",
      "Иван Петров | Смърт · 1960",
      "Иван Петров | Местоживеене",
    ]);
    // Read-only: the form opens only with the button.
    expect(dialog.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows a plain count for a place with only its own events", async () => {
    const user = userEvent.setup();
    openTreeWithEvents();
    renderApp("/places");

    await user.click(await screen.findByRole("button", { name: "Разгъни всички" }));
    const dialog = await viewPlace("Света Неделя", "Света Неделя, София, България");
    expect(await dialog.findByText("2 събития")).toBeVisible();
    expect(rowTexts(dialog)[0]).toBe("Мария Петрова | Кръщене · 1895");
  });

  it("links each partner of a couple to their own profile", async () => {
    const user = userEvent.setup();
    const { ivan, maria } = openTreeWithEvents();
    renderApp("/places");

    const dialog = await viewPlace("София", "София, България");
    const couple = within((await dialog.findAllByRole("listitem"))[2] as HTMLElement);
    expect(couple.getByRole("link", { name: "Иван Петров" })).toHaveAttribute(
      "href",
      expect.stringMatching(new RegExp(`/people/${ivan}$`)),
    );
    const link = couple.getByRole("link", { name: "Мария Петрова" });
    expect(link).toHaveAttribute("href", expect.stringMatching(new RegExp(`/people/${maria}$`)));
    await user.click(link);
    expect(await screen.findByRole("heading", { name: "Мария Петрова" })).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says when a place has no events and still offers to edit it", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/places");

    await expandPlovdiv();
    const dialog = await viewPlace("Асеновград", "Асеновград, Пловдив, България");
    expect(await dialog.findByText("Не се използва в събития.")).toBeVisible();
    expect(dialog.queryByRole("list")).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Редактирай" }));
    const form = await findDialog("Редакция на място");
    expect(await form.findByRole("textbox", { name: "Име" })).toHaveValue("Асеновград");
  });

  it("opens with Enter and gives the focus back to the place, also after the form", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/places");

    const row = await screen.findByRole("button", { name: "Пловдив" });
    row.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Пловдив, България" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(row).toHaveFocus());

    const form = await openPlace("Пловдив");
    await waitFor(() => expect(form.getByRole("textbox", { name: "Име" })).toHaveFocus());
    await user.click(form.getByRole("button", { name: "Отказ" }));
    await waitFor(() => expect(row).toHaveFocus());

    // "Add place" gets the focus back itself, not the place opened before it.
    const add = screen.getByRole("button", { name: "Добави място" });
    await user.click(add);
    await user.click(await screen.findByRole("button", { name: "Отказ" }));
    await waitFor(() => expect(add).toHaveFocus());
  });

  it("opens from a link, and its form can be closed", async () => {
    const user = userEvent.setup();
    const { sofia } = openTreeWithEvents();
    renderApp(`/places?place=${sofia}`);

    const dialog = await findDialog("София, България");
    await user.click(await dialog.findByRole("button", { name: "Редактирай" }));
    const form = await findDialog("Редакция на място");
    await user.click(await form.findByRole("button", { name: "Отказ" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows an error when the events cannot be loaded", async () => {
    const { backend } = openTreeWithEvents();
    backend.failNext("place_events", "recordNotFound");
    renderApp("/places");

    const dialog = await viewPlace("София", "София, България");
    expect(await dialog.findByRole("alert")).toBeVisible();
    // Nothing is said about the number of events, and the place can still be edited.
    expect(dialog.queryByText(/събити/)).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(dialog.getByRole("button", { name: "Редактирай" }));
    const form = await findDialog("Редакция на място");
    expect(await form.findByRole("textbox", { name: "Име" })).toHaveValue("София");
  });

  it("puts the focus in the name when the form loads after it opened", async () => {
    const { backend } = openTree();
    const answer = backend.hold("get_place");
    renderApp("/places");

    const form = await openPlace("Пловдив");
    // The dialog has set the focus before there is a form in it.
    const dialog = screen.getByRole("dialog", { name: "Редакция на място" });
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
    answer();
    const name = await form.findByRole("textbox", { name: "Име" });
    await waitFor(() => expect(name).toHaveFocus());
  });

  it("keeps only the visible rows of a long list in the page", async () => {
    const { backend, bulgaria } = openTree();
    backend.addPeople(
      ...Array.from({ length: 800 }, (_, position) =>
        personData("Човек", String(position), {
          events: [eventData("residence", null, { id: bulgaria })],
        }),
      ),
    );
    renderApp("/places");

    const dialog = await viewPlace("България", "България");
    expect(await dialog.findByText("801 събития: 800 тук, 1 в местата в него")).toBeVisible();
    const rows = dialog.getAllByRole("listitem");
    expect(rows.length).toBeLessThan(50);
    expect(rows[0]).toHaveAttribute("aria-setsize", "801");
  });
});

describe("places view", () => {
  it("shows the places as a hierarchy that opens and closes", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/places");

    const tree = await screen.findByRole("tree", { name: "Места" });
    expect(screen.getByText("4 места")).toBeVisible();
    // Countries start open, the rest closed.
    expect(within(tree).getByRole("treeitem", { name: "България" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(tree).getByRole("treeitem", { name: "Пловдив" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(within(tree).queryByRole("treeitem", { name: "Баня" })).not.toBeInTheDocument();

    await expandPlovdiv();
    const banya = within(tree).getByRole("treeitem", { name: "Баня" });
    expect(within(banya).getByText("село")).toBeVisible();
    expect(within(banya).getByText("1 събитие")).toBeVisible();
    // Sorted by the Bulgarian alphabet inside each level.
    const names = within(tree)
      .getAllByRole("treeitem")
      .map((item) => item.getAttribute("aria-label"));
    expect(names).toEqual(["България", "Пловдив", "Асеновград", "Баня"]);

    await user.click(screen.getByRole("button", { name: "Скрий местата в „България“" }));
    expect(within(tree).queryByRole("treeitem", { name: "Пловдив" })).not.toBeInTheDocument();
  });

  it("finds places by old names, in Latin too, and shows their full names", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/places");

    await user.type(await screen.findByRole("textbox", { name: "Търсене на места" }), "Stanimaka");
    const results = await screen.findByRole("list", { name: "Намерени места" });
    expect(within(results).getByText("Асеновград, Пловдив, България")).toBeVisible();
    expect(within(results).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("1 от 4")).toBeVisible();

    await user.clear(screen.getByRole("textbox", { name: "Търсене на места" }));
    await user.type(screen.getByRole("textbox", { name: "Търсене на места" }), "Захари");
    expect(await screen.findByText("Никой не отговаря на „Захари“.")).toBeVisible();
  });

  it("counts the events inside a closed place, and only its own when it is open", async () => {
    const user = userEvent.setup();
    openTreeWithTotals();
    renderApp("/places");

    await screen.findByRole("tree", { name: "Места" });
    expect(visibleCounts()).toEqual([
      ["България", null],
      ["Варна", "1 събитие"],
      ["София", "7 събития"],
    ]);
    await user.hover(screen.getByText("7 събития"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("5 тук и 2 в местата в него");

    await user.click(screen.getByRole("button", { name: "Покажи местата в „София“" }));
    expect(visibleCounts()).toEqual([
      ["България", null],
      ["Варна", "1 събитие"],
      ["София", "5 събития"],
      ["Света Неделя", "2 събития"],
    ]);

    await user.click(screen.getByRole("button", { name: "Скрий местата в „България“" }));
    expect(visibleCounts()).toEqual([["България", "8 събития"]]);
  });

  it("opens and closes the whole hierarchy with the two buttons", async () => {
    const user = userEvent.setup();
    openTreeWithTotals();
    renderApp("/places");

    const expandAll = await screen.findByRole("button", { name: "Разгъни всички" });
    const collapseAll = screen.getByRole("button", { name: "Свий всички" });
    const names = () => visibleCounts().map(([name]) => name);

    await user.click(expandAll);
    expect(names()).toEqual(["България", "Варна", "София", "Света Неделя"]);
    await user.click(collapseAll);
    expect(names()).toEqual(["България"]);
    // Every level is closed, not only the top one.
    await user.click(screen.getByRole("button", { name: "Покажи местата в „България“" }));
    expect(names()).toEqual(["България", "Варна", "София"]);
    // A place opened or closed by hand does not change what the buttons do.
    await user.click(expandAll);
    expect(names()).toEqual(["България", "Варна", "София", "Света Неделя"]);
  });

  it("shows only the own events of the places found", async () => {
    const user = userEvent.setup();
    openTreeWithTotals();
    renderApp("/places");

    await user.type(await screen.findByRole("textbox", { name: "Търсене на места" }), "София");
    const results = await screen.findByRole("list", { name: "Намерени места" });
    const row = within(results).getByText("София, България").closest("li") as HTMLElement;
    expect(within(row).getByText("5 събития")).toBeVisible();
    expect(screen.getByRole("button", { name: "Разгъни всички" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Свий всички" })).toBeDisabled();
  });

  it("updates the totals when a place moves under another one", async () => {
    const user = userEvent.setup();
    openTreeWithTotals();
    renderApp("/places");

    await screen.findByRole("tree", { name: "Места" });
    const dialog = await openPlace("Варна");
    await user.clear(dialog.getByLabelText("Част от"));
    await user.type(dialog.getByLabelText("Част от"), "София");
    await user.click(await screen.findByRole("option", { name: /^София, България/ }));
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    expect(await screen.findByText("8 събития")).toBeVisible();
    expect(visibleCounts()).toEqual([
      ["България", null],
      ["София", "8 събития"],
    ]);
  });

  it("adds a place inside another one", async () => {
    const user = userEvent.setup();
    const { backend, plovdiv } = openTree();
    renderApp("/places");

    await user.click(await screen.findByRole("button", { name: "Добави място" }));
    const dialog = await findDialog("Ново място");
    await user.type(dialog.getByRole("textbox", { name: "Име" }), "Карлово");
    await user.type(dialog.getByLabelText("Част от"), "Плов");
    await user.click(await screen.findByRole("option", { name: /^Пловдив, България/ }));
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("create_place")).toHaveLength(1));
    expect(backend.callsTo("create_place")[0]).toEqual({
      place: {
        kind: "village",
        name: "Карлово",
        parentId: plovdiv,
        latitude: null,
        longitude: null,
        otherNames: [],
        note: "",
      },
    });
    await expandPlovdiv();
    expect(await screen.findByRole("treeitem", { name: "Карлово" })).toBeVisible();
  });

  it("does not save a parent that is not in the list", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/places");

    await user.click(await screen.findByRole("button", { name: "Добави място" }));
    const dialog = await findDialog("Ново място");
    await user.type(dialog.getByRole("textbox", { name: "Име" }), "Карлово");
    await user.type(dialog.getByLabelText("Част от"), "Нямамясто");
    expect(dialog.getByText("Изберете място от списъка.")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Запази" })).toBeDisabled();
  });

  it("edits a place, its old names and its coordinates", async () => {
    const user = userEvent.setup();
    const { backend, asenovgrad, plovdiv } = openTree();
    renderApp("/places");

    await expandPlovdiv();
    const dialog = await openPlace("Асеновград");
    expect(dialog.getByRole("textbox", { name: "Име" })).toHaveValue("Асеновград");
    expect(dialog.getByLabelText("Част от")).toHaveValue("Пловдив, България");
    expect(dialog.getByRole("textbox", { name: "Старо или друго име" })).toHaveValue("Станимака");

    await user.type(dialog.getByLabelText("Период"), "до 1934");
    expect(dialog.getByText("Разбрано като: до 1934")).toBeVisible();
    await user.click(dialog.getByRole("textbox", { name: "Географска ширина" }));
    await user.paste("42.0167, 24.8667");
    expect(dialog.getByRole("textbox", { name: "Географска дължина" })).toHaveValue("24.8667");
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("update_place")).toHaveLength(1));
    expect(backend.callsTo("update_place")[0]).toEqual({
      id: asenovgrad,
      place: {
        kind: "town",
        name: "Асеновград",
        parentId: plovdiv,
        latitude: 42.0167,
        longitude: 24.8667,
        otherNames: [
          {
            id: expect.any(Number) as number,
            name: "Станимака",
            date: { kind: "period", end: { year: 1934 } },
            note: "",
          },
        ],
        note: "",
      },
    });
  });

  it("does not offer a place or the places inside it as its parent", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/places");

    const dialog = await openPlace("България");
    await user.type(dialog.getByLabelText("Част от"), "Баня");
    expect(screen.queryByRole("option", { name: /Баня/ })).not.toBeInTheDocument();
  });

  it("shows where a place is used and deletes only unused places", async () => {
    const user = userEvent.setup();
    const { backend, asenovgrad } = openTree();
    renderApp("/places");

    await expandPlovdiv();
    let dialog = await openPlace("Баня");
    expect(await dialog.findByText("Иван Петров · Раждане · 1890")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Изтрий" })).toBeDisabled();
    expect(
      dialog.getByText(
        "Не може да се изтрие, докато се използва в събития или има други места в себе си.",
      ),
    ).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Отказ" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    dialog = await openPlace("Асеновград");
    expect(await dialog.findByText("Не се използва в събития.")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Изтрий" }));
    await user.click(await dialog.findByRole("button", { name: "Изтрий" }));

    await waitFor(() => expect(backend.places.has(asenovgrad)).toBe(false));
    expect(
      await screen.findByRole("button", { name: "Отмени: изтриване на място Асеновград" }),
    ).toBeVisible();
  });
});
