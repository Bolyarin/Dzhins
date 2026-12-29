import { notifications } from "@mantine/notifications";
import { emit } from "@tauri-apps/api/event";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "../../i18n";
import {
  FakeBackend,
  gedcomPreview,
  importReport,
  personData,
  placeData,
  sourceData,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

const FILE = "D:\\Дървета\\Роднини.dzhins";

/** The open tree with two old Ivans, and a file with one more, a place and a source. */
function openTree(file = FILE) {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [ivan, double] = backend.addPeople(
    personData("Иван", "Петров"),
    personData("Йоан", "Петров"),
  ) as [number, number];
  const [banya] = backend.addPlaces(placeData("Баня", "village")) as [number];
  const [register] = backend.addSources(sourceData("Регистър")) as [number];
  backend.addDuplicates("person", [ivan, double]);
  backend.dialogResult = file;
  backend.treeToAdd = () => {
    const [added] = backend.addPeople(personData("Ivan", "Petrov")) as [number];
    const [place] = backend.addPlaces(placeData("Banya", "village")) as [number];
    const [source] = backend.addSources(sourceData("Register")) as [number];
    backend.addDuplicates("person", [ivan, added]);
    backend.addDuplicates("place", [banya, place]);
    backend.addDuplicates("source", [register, source]);
  };
  return { backend, tree: backend.open?.path ?? "" };
}

async function chooseFile(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Добави дърво в това" }));
  return within(await screen.findByRole("dialog", { name: "Добави дърво в това" }));
}

const OLD_PAIR = "Двойка: Иван Петров и Йоан Петров";
const CROSS_PAIR = "Двойка: Иван Петров и Ivan Petrov";
const FILTER = "Само между старите и добавените";

afterEach(async () => {
  // They outlive the page, and only five are shown at once.
  notifications.clean();
  notifications.cleanQueue();
  await i18n.changeLanguage("bg");
});

describe("adding a tree into the open one", () => {
  it("adds a .dzhins as one step and shows the pairs with what was there", async () => {
    const user = userEvent.setup();
    const { backend, tree } = openTree();
    renderApp("/people");

    const dialog = await chooseFile(user);
    const pick = backend.callsTo("plugin:dialog|open")[0] as {
      options: { filters: { extensions: string[] }[] };
    };
    expect(pick.options.filters[0]?.extensions).toEqual(["dzhins", "ged", "gdz", "zip"]);
    expect(dialog.getByText(/„Роднини.dzhins“ се добавя в „Желеви“/)).toBeVisible();
    expect(dialog.getByText(/резервно копие/)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Добави" }));

    expect(await screen.findByRole("region", { name: CROSS_PAIR })).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(backend.callsTo("add_tree")).toEqual([{ tree, path: FILE, options: null }]);
    expect(backend.callsTo("gedcom_preview")).toEqual([]);
    expect(screen.getByText("1 човек е добавен в „Желеви“.")).toBeVisible();

    // Only the pairs between old and added people, until the user wants all.
    const filter = screen.getByRole("checkbox", { name: FILTER });
    expect(filter).toBeChecked();
    expect(screen.getByText("1 двойка")).toBeVisible();
    expect(screen.queryByRole("region", { name: OLD_PAIR })).toBeNull();
    await user.click(filter);
    expect(screen.getByText("2 двойки")).toBeVisible();
    expect(screen.getByRole("region", { name: OLD_PAIR })).toBeVisible();
    await user.click(filter);

    await user.click(screen.getByRole("tab", { name: "Места" }));
    expect(await screen.findByRole("region", { name: "Двойка: Баня и Banya" })).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Източници" }));
    expect(
      await screen.findByRole("region", { name: "Двойка: Регистър и Register" }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Отмени: добавяне на дърво Роднини/ }));
    expect(
      await screen.findByText("Няма вероятни дубликати между старите и добавените."),
    ).toBeVisible();
    expect(backend.people.size).toBe(2);
  });

  it("switches to the first tab with new pairs, and the user can go on from there", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    const [banya] = [...backend.places.keys()] as [number];
    // Only places are added; the old pair of people does not count.
    backend.treeToAdd = () => {
      const [place] = backend.addPlaces(placeData("Banya", "village")) as [number];
      backend.addDuplicates("place", [banya, place]);
    };
    renderApp("/duplicates");
    await user.click(await screen.findByRole("tab", { name: "Източници" }));
    expect(await screen.findByText("0 двойки")).toBeVisible();

    const dialog = await chooseFile(user);
    const answer = backend.hold("duplicates");
    await user.click(dialog.getByRole("button", { name: "Добави" }));
    expect(await screen.findByRole("checkbox", { name: FILTER })).toBeChecked();
    // Nothing is said about pairs until the tab is chosen.
    expect(screen.queryByText(/двойк/)).toBeNull();
    answer();
    expect(await screen.findByRole("region", { name: "Двойка: Баня и Banya" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Места" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("1 двойка")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "Източници" }));
    expect(await screen.findByText("0 двойки")).toBeVisible();
  });

  it("keeps the tab when the add brings no pairs, and a tab the user clicks meanwhile", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    const { treeToAdd } = backend;
    renderApp("/duplicates");
    await user.click(await screen.findByRole("tab", { name: "Източници" }));

    backend.treeToAdd = () => {};
    await user.click((await chooseFile(user)).getByRole("button", { name: "Добави" }));
    expect(
      await screen.findByText("Няма вероятни дубликати между старите и добавените."),
    ).toBeVisible();
    const sources = screen.getByRole("tab", { name: "Източници" });
    expect(sources).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    backend.treeToAdd = treeToAdd;
    const dialog = await chooseFile(user);
    const answer = backend.hold("duplicates");
    await user.click(dialog.getByRole("button", { name: "Добави" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The page of the new visit is there: the text of the last one is gone.
    await waitFor(() => expect(screen.queryByText(/^Няма вероятни дубликати/)).toBeNull());
    const places = screen.getByRole("tab", { name: "Места" });
    await user.click(places);
    answer();
    expect(await screen.findByRole("region", { name: "Двойка: Баня и Banya" })).toBeVisible();
    expect(places).toHaveAttribute("aria-selected", "true");
  });

  it("starts filtered again after another add, and is not filtered from the menu", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/duplicates");
    expect(await screen.findByRole("region", { name: OLD_PAIR })).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: FILTER })).toBeNull();

    for (let i = 0; i < 2; i++) {
      const dialog = await chooseFile(user);
      await user.click(dialog.getByRole("button", { name: "Добави" }));
      const filter = await screen.findByRole("checkbox", { name: FILTER });
      await waitFor(() => expect(filter).toBeChecked());
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await user.click(filter);
      expect(filter).not.toBeChecked();
    }
    await user.click(screen.getByRole("link", { name: "Дубликати" }));
    await waitFor(() => expect(screen.queryByRole("checkbox", { name: FILTER })).toBeNull());
    expect(screen.getByRole("region", { name: OLD_PAIR })).toBeVisible();
  });

  it("previews a GEDCOM file and shows its report before the duplicates", async () => {
    const user = userEvent.setup();
    const file = "C:\\Users\\me\\Downloads\\Роднини.GED";
    const { backend, tree } = openTree(file);
    backend.gedcomPreview = gedcomPreview({
      patronymicCandidates: 12,
      patronymicSuggested: true,
      patronymicExamples: [{ given: "Иван", patronymic: "Петров", surname: "Желев" }],
    });
    backend.importReport = importReport({
      warnings: [{ kind: "date", line: 42, text: "по време на войната" }],
    });
    renderApp("/people");

    const dialog = await chooseFile(user);
    expect(await dialog.findByText("120")).toBeVisible();
    expect(dialog.queryByRole("textbox", { name: /Име на новото дърво/ })).toBeNull();
    await user.click(dialog.getByRole("checkbox", { name: "Второто име е презиме" }));
    await user.click(dialog.getByRole("button", { name: "Добави" }));

    const report = within(
      await screen.findByRole("dialog", { name: "Добавянето на „Роднини.GED“ завърши" }),
    );
    expect(report.getByText("Предупреждение (1)")).toBeVisible();
    expect(backend.callsTo("add_tree")).toEqual([
      {
        tree,
        path: file,
        options: { encoding: "utf8", splitPatronymic: false, language: "bg" },
      },
    ]);
    expect(backend.callsTo("import_gedcom")).toEqual([]);
    await user.click(report.getByRole("button", { name: "Затвори" }));
    expect(await screen.findByRole("region", { name: CROSS_PAIR })).toBeVisible();
    expect(backend.callsTo("add_tree")).toHaveLength(1);
  });

  it("does not filter another tree that was opened while the report was shown", async () => {
    const user = userEvent.setup();
    const { backend } = openTree("C:\\Роднини.ged");
    const other = treeItem("Петрови");
    backend.trees.push(other);
    backend.importReport = importReport({
      warnings: [{ kind: "date", line: 42, text: "по време на войната" }],
    });
    renderApp("/people");
    const dialog = await chooseFile(user);
    await user.click(await dialog.findByRole("button", { name: "Добави" }));
    const report = within(await screen.findByRole("dialog", { name: /Роднини.ged/ }));

    await act(() => emit("open-tree-file", other.path));
    await waitFor(() => expect(backend.open?.path).toBe(other.path));
    await user.click(report.getByRole("button", { name: "Затвори" }));
    expect(await screen.findByText("1 човек е добавен в „Желеви“.")).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Дубликати" })).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: FILTER })).toBeNull();
  });

  it("goes straight to the duplicates when the GEDCOM file has no warnings", async () => {
    const user = userEvent.setup();
    openTree("C:\\Роднини.gdz");
    renderApp("/people");
    const dialog = await chooseFile(user);
    await user.click(await dialog.findByRole("button", { name: "Добави" }));
    expect(await screen.findByRole("region", { name: CROSS_PAIR })).toBeVisible();
  });

  it("does nothing when the file dialog or the dialog is cancelled", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    backend.dialogResult = null;
    renderApp("/people");
    await user.click(await screen.findByRole("button", { name: "Добави дърво в това" }));
    await waitFor(() => expect(backend.callsTo("plugin:dialog|open")).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();

    backend.dialogResult = FILE;
    const dialog = await chooseFile(user);
    await user.click(dialog.getByRole("button", { name: "Отказ" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(backend.callsTo("add_tree")).toEqual([]);
  });

  it("keeps the dialog with the error, so the user can try again", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    backend.failNext("add_tree", "inUse");
    renderApp("/people");
    const dialog = await chooseFile(user);
    await user.click(dialog.getByRole("button", { name: "Добави" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Дървото вече е отворено в друг прозорец или програма.",
    );
    expect(backend.people.size).toBe(2);
    await user.click(dialog.getByRole("button", { name: "Добави" }));
    expect(await screen.findByRole("region", { name: CROSS_PAIR })).toBeVisible();
  });

  it("refuses the open tree itself", async () => {
    const user = userEvent.setup();
    const { backend, tree } = openTree();
    backend.dialogResult = tree.toUpperCase().replaceAll("\\", "/");
    renderApp("/people");
    const dialog = await chooseFile(user);
    expect(dialog.getByRole("alert")).toHaveTextContent("„Желеви“ е отвореното дърво.");
    expect(dialog.queryByRole("button", { name: "Добави" })).toBeNull();
    expect(backend.callsTo("add_tree")).toEqual([]);
  });

  it("is offered only when a tree is open", async () => {
    new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/");
    await screen.findByRole("listitem", { name: "Желеви" });
    expect(screen.queryByRole("button", { name: "Добави дърво в това" })).toBeNull();
  });

  it("speaks English too", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    openTree();
    renderApp("/people");
    await user.click(await screen.findByRole("button", { name: "Add a tree into this one" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add a tree into this one" }));
    await user.click(dialog.getByRole("button", { name: "Add" }));
    expect(
      await screen.findByRole("checkbox", { name: "Only between the old and the added ones" }),
    ).toBeChecked();
    expect(screen.getByText("1 person was added into “Желеви”.")).toBeVisible();
  });
});
