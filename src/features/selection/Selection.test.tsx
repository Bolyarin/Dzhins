import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOLDER,
  FakeBackend,
  familyData,
  personData,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

/** Георги ← Иван; Иван + Елена → Петър. (Arrows point from parents to children.) */
function openTree() {
  const backend = new FakeBackend([
    treeItem("Желеви", { isOpen: true }),
    treeItem("Петрови"),
  ]).install();
  const [georgi, ivan, elena, petar] = backend.addPeople(
    personData("Георги", "Петров", { sex: "male" }),
    personData("Иван", "Петров", { sex: "male" }),
    personData("Елена", "Петрова", { sex: "female" }),
    personData("Петър", "Петров", { sex: "male" }),
  ) as [number, number, number, number];
  backend.addFamilies(familyData(georgi, null, [ivan]), familyData(ivan, elena, [petar]));
  return { backend, ids: { georgi, ivan, elena, petar } };
}

const checkbox = (name: string) => screen.findByRole("checkbox", { name: `Избери ${name}` });
const header = () => screen.getByRole("checkbox", { name: "Избери всички показани" });
const findBar = async () => within(await screen.findByRole("group", { name: "Избрани хора" }));
const noBar = () =>
  waitFor(() =>
    expect(screen.queryByRole("group", { name: "Избрани хора" })).not.toBeInTheDocument(),
  );

describe("choosing people in the list", () => {
  it("chooses with the checkbox without opening the profile", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");

    await user.click(await checkbox("Иван Петров"));
    expect(await checkbox("Иван Петров")).toBeChecked();
    expect((await findBar()).getByText("Избран: 1 човек")).toBeVisible();
    expect(screen.getByRole("table", { name: "Хора" })).toBeInTheDocument();

    await user.click(await checkbox("Елена Петрова"));
    expect((await findBar()).getByText("Избрани: 2 души")).toBeVisible();
    await user.click((await findBar()).getByRole("button", { name: "Изчисти" }));
    await noBar();
    expect(await checkbox("Иван Петров")).not.toBeChecked();
  });

  it("chooses with Space on the row and opens with Enter", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");

    const row = (await checkbox("Иван Петров")).closest("tr") as HTMLElement;
    row.focus();
    await user.keyboard(" ");
    expect(await checkbox("Иван Петров")).toBeChecked();
    await user.keyboard(" ");
    expect(await checkbox("Иван Петров")).not.toBeChecked();
    // In the checkbox itself Space counts once.
    (await checkbox("Иван Петров")).focus();
    await user.keyboard(" ");
    expect(await checkbox("Иван Петров")).toBeChecked();

    row.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Иван Петров", level: 2 })).toBeVisible();
  });

  it("chooses only the shown people with the checkbox of the header", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");
    await user.click(await checkbox("Георги Петров"));
    expect(header()).toBePartiallyChecked();

    const search = screen.getByRole("textbox", { name: "Търсене на хора" });
    await user.type(search, "Петрова");
    await waitFor(() =>
      expect(screen.queryByRole("checkbox", { name: /Георги/ })).not.toBeInTheDocument(),
    );
    expect(header()).not.toBeChecked();
    expect(header()).not.toBePartiallyChecked();
    await user.click(header());
    expect(header()).toBeChecked();
    // Георги is hidden by the search, but still chosen.
    expect((await findBar()).getByText("Избрани: 2 души")).toBeVisible();
    await user.click(header());
    expect((await findBar()).getByText("Избран: 1 човек")).toBeVisible();

    await user.clear(search);
    expect(await checkbox("Георги Петров")).toBeChecked();
    expect(await checkbox("Елена Петрова")).not.toBeChecked();
  });

  it("adds ancestors, descendants and partners of the chosen", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp("/people");
    await user.click(await checkbox("Иван Петров"));

    await user.click((await findBar()).getByRole("button", { name: "+ потомците му" }));
    expect(await (await findBar()).findByText("Избрани: 2 души")).toBeVisible();
    expect(await checkbox("Петър Петров")).toBeChecked();
    expect(backend.callsTo("extend_selection").at(-1)).toEqual({
      people: [ids.ivan],
      add: "descendants",
    });
    await user.click((await findBar()).getByRole("button", { name: "+ партньорите" }));
    expect(await (await findBar()).findByText("Избрани: 3 души")).toBeVisible();
    await user.click((await findBar()).getByRole("button", { name: "+ предците им" }));
    expect(await (await findBar()).findByText("Избрани: 4 души")).toBeVisible();
    expect(header()).toBeChecked();
  });

  it("forgets a deleted person", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");
    await user.click(await checkbox("Иван Петров"));
    await user.click(await checkbox("Елена Петрова"));

    await user.click(screen.getByRole("cell", { name: "Иван Петров" }));
    await user.click(await screen.findByRole("button", { name: "Редактирай" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
    await user.click(await dialog.findByRole("button", { name: "Изтрий" }));
    await user.click(dialog.getByRole("button", { name: "Изтрий" }));

    expect(await (await findBar()).findByText("Избран: 1 човек")).toBeVisible();
    expect(await checkbox("Елена Петрова")).toBeChecked();
  });

  it("starts empty in another tree", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");
    await user.click(await checkbox("Иван Петров"));
    await findBar();

    await user.click(screen.getByRole("link", { name: "Дървета" }));
    const other = within(await screen.findByRole("listitem", { name: "Петрови" }));
    await user.click(other.getByRole("button", { name: "Отвори" }));
    await user.click(await screen.findByRole("link", { name: "Хора" }));
    // The fake backend has the same people in every tree.
    expect(await checkbox("Иван Петров")).not.toBeChecked();
    await noBar();
  });
});

describe("saving the chosen people", () => {
  it("saves them as a new tree and opens it only when asked", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp("/people");
    await user.click(await checkbox("Иван Петров"));
    await user.click(await checkbox("Петър Петров"));
    await user.click((await findBar()).getByRole("button", { name: "Запиши като ново дърво" }));

    const dialog = within(
      await screen.findByRole("dialog", { name: "Ново дърво от избраните хора" }),
    );
    // A name that is taken is refused, and the dialog stays.
    const name = dialog.getByRole("textbox", { name: /Име/ });
    await user.type(name, "Петрови");
    await user.click(dialog.getByRole("button", { name: "Запиши" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "В тази папка вече има дърво с това име.",
    );

    await user.clear(name);
    await user.type(name, "Клонът на Иван");
    await user.click(dialog.getByRole("button", { name: "Запиши" }));
    expect(await screen.findByText("Дървото „Клонът на Иван“ е записано.")).toBeInTheDocument();
    expect(backend.callsTo("save_people_as_tree").at(-1)).toEqual({
      people: [ids.ivan, ids.petar],
      folder: DEFAULT_FOLDER,
      name: "Клонът на Иван",
    });
    expect(backend.callsTo("open_tree")).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Отвори" }));
    expect(await screen.findByRole("heading", { name: "Семеен изглед" })).toBeInTheDocument();
    expect(backend.callsTo("open_tree")).toEqual([
      { path: `${DEFAULT_FOLDER}\\Клонът на Иван.dzhins` },
    ]);
    await noBar();
  });

  it("exports them to GEDCOM", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    backend.dialogResult = "C:\\Users\\me\\Desktop\\част.ged";
    renderApp("/people");
    await user.click(await checkbox("Иван Петров"));
    await user.click(await checkbox("Петър Петров"));
    await user.click((await findBar()).getByRole("button", { name: "Експорт в GEDCOM" }));

    const dialog = within(await screen.findByRole("dialog", { name: "Експорт (GEDCOM)" }));
    expect(dialog.getByText("Само избраните 2 души.")).toBeInTheDocument();
    expect(dialog.queryByRole("checkbox", { name: "Само клон" })).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Изнеси…" }));

    await waitFor(() => expect(backend.callsTo("export_gedcom")).toHaveLength(1));
    expect(backend.callsTo("export_gedcom")[0]).toMatchObject({
      options: { people: [ids.ivan, ids.petar], branch: null },
    });
    const save = backend.callsTo("plugin:dialog|save")[0] as { options: { defaultPath: string } };
    expect(save.options.defaultPath).toBe(`${DEFAULT_FOLDER}\\Желеви - избрани хора.ged`);
  });
});
