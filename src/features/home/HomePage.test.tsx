import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DEFAULT_FOLDER, FakeBackend, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

async function row(name: string) {
  return within(await screen.findByRole("listitem", { name }));
}

async function chooseAction(name: string, action: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: `Действия за ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}

describe("start screen", () => {
  it("shows a hint when there are no trees", async () => {
    renderApp("/");
    expect(await screen.findByText("Все още нямаш дървета.")).toBeVisible();
  });

  it("lists the trees with their state", async () => {
    new FakeBackend([
      treeItem("Желеви", { isOpen: true }),
      treeItem("Копие", { lastOpened: null }),
      treeItem("Изгубено", { exists: false }),
    ]).install();
    renderApp("/");

    const open = await row("Желеви");
    expect(open.getByText("Отворено")).toBeVisible();
    expect(open.getByRole("button", { name: "Затвори" })).toBeVisible();
    expect(open.getByText(DEFAULT_FOLDER)).toBeVisible();

    expect((await row("Копие")).getByText("Още не е отваряно")).toBeVisible();

    const missing = await row("Изгубено");
    expect(missing.getByText("Файлът липсва")).toBeVisible();
    expect(missing.getByRole("button", { name: "Отвори" })).toBeDisabled();
  });

  it("creates a tree in the default folder and opens it", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend().install();
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Ново дърво" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Ново дърво" }));
    await waitFor(() => expect(dialog.getByLabelText("Папка")).toHaveValue(DEFAULT_FOLDER));
    await user.type(dialog.getByRole("textbox", { name: /Име на дървото/ }), "Желеви");
    await user.click(dialog.getByRole("button", { name: "Създай" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(backend.callsTo("create_tree")).toEqual([{ folder: DEFAULT_FOLDER, name: "Желеви" }]);
    expect((await row("Желеви")).getByText("Отворено")).toBeVisible();
    // The tree views are now available and the window title names the tree.
    expect(screen.getByRole("link", { name: "Хора" })).not.toHaveAttribute("data-disabled");
    expect(document.title).toBe("Желеви — Джинс");
  });

  it("creates a tree in a folder chosen in the dialog", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend().install();
    backend.dialogResult = "D:\\Семейство";
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Ново дърво" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Ново дърво" }));
    await user.click(dialog.getByRole("button", { name: "Избери…" }));
    await waitFor(() => expect(dialog.getByLabelText("Папка")).toHaveValue("D:\\Семейство"));
    await user.type(dialog.getByRole("textbox", { name: /Име на дървото/ }), "Желеви");
    await user.click(dialog.getByRole("button", { name: "Създай" }));

    await waitFor(() =>
      expect(backend.callsTo("create_tree")).toEqual([{ folder: "D:\\Семейство", name: "Желеви" }]),
    );
  });

  it("keeps the dialog open and explains why creating failed", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend().install();
    backend.failNext("create_tree", "alreadyExists");
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Ново дърво" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Ново дърво" }));
    await user.type(dialog.getByRole("textbox", { name: /Име на дървото/ }), "Желеви");
    await waitFor(() => expect(dialog.getByRole("button", { name: "Създай" })).toBeEnabled());
    await user.click(dialog.getByRole("button", { name: "Създай" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "В тази папка вече има дърво с това име.",
    );
    expect(screen.getByRole("dialog", { name: "Ново дърво" })).toBeVisible();
  });

  it("opens a tree from the list and closes it again", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/");

    await user.click((await row("Желеви")).getByRole("button", { name: "Отвори" }));
    expect(await (await row("Желеви")).findByText("Отворено")).toBeVisible();
    expect(backend.callsTo("open_tree")).toEqual([{ path: treeItem("Желеви").path }]);

    await user.click((await row("Желеви")).getByRole("button", { name: "Затвори" }));
    await waitFor(() => expect(backend.callsTo("close_tree")).toHaveLength(1));
    expect(await screen.findByRole("link", { name: "Хора" })).toHaveAttribute(
      "data-disabled",
      "true",
    );
  });

  it("opens a file chosen in the file dialog", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend().install();
    backend.dialogResult = "E:\\Архив\\Стари.dzhins";
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Отвори файл" }));
    expect(await row("Стари")).toBeTruthy();
    expect(backend.callsTo("open_tree")).toEqual([{ path: "E:\\Архив\\Стари.dzhins" }]);
  });

  it("does nothing when the file dialog is cancelled", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend().install();
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Отвори файл" }));
    await waitFor(() => expect(backend.callsTo("plugin:dialog|open")).toHaveLength(1));
    expect(backend.callsTo("open_tree")).toEqual([]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains why a file could not be opened", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви")]).install();
    backend.failNext("open_tree", "notATree");
    renderApp("/");

    await user.click((await row("Желеви")).getByRole("button", { name: "Отвори" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Този файл не е дърво на Джинс.");
  });

  it("renames a tree", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/");

    await chooseAction("Желеви", "Преименувай");
    const dialog = within(await screen.findByRole("dialog", { name: "Преименуване на дърво" }));
    const input = dialog.getByRole("textbox", { name: /Име на дървото/ });
    expect(input).toHaveValue("Желеви");
    await user.clear(input);
    await user.type(input, "Желеви и Петрови");
    await user.click(dialog.getByRole("button", { name: "Преименувай" }));

    expect(await row("Желеви и Петрови")).toBeTruthy();
    expect(backend.callsTo("rename_tree")).toEqual([
      { path: treeItem("Желеви").path, newName: "Желеви и Петрови" },
    ]);
  });

  it("does not offer renaming or deleting the open tree", async () => {
    const user = userEvent.setup();
    new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Действия за Желеви" }));
    expect(await screen.findByRole("menuitem", { name: "Преименувай" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Изтрий" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Премахни от списъка" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Дублирай" })).toBeEnabled();
  });

  it("duplicates a tree under a suggested name", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/");

    await chooseAction("Желеви", "Дублирай");
    const dialog = within(await screen.findByRole("dialog", { name: "Дублиране на дърво" }));
    expect(dialog.getByRole("textbox", { name: /Име на дървото/ })).toHaveValue("Желеви (копие)");
    await user.click(dialog.getByRole("button", { name: "Дублирай" }));

    expect(await row("Желеви (копие)")).toBeTruthy();
    expect(backend.callsTo("duplicate_tree")).toEqual([
      { path: treeItem("Желеви").path, newName: "Желеви (копие)" },
    ]);
  });

  it("moves a tree to the recycle bin after confirmation", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви"), treeItem("Петрови")]).install();
    renderApp("/");

    await chooseAction("Желеви", "Изтрий");
    const dialog = within(await screen.findByRole("dialog", { name: "Изтриване на дърво" }));
    expect(dialog.getByText(/„Желеви“ ще бъде преместено в кошчето/)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Премести в кошчето" }));

    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "Желеви" })).not.toBeInTheDocument(),
    );
    expect(backend.callsTo("trash_tree")).toEqual([{ path: treeItem("Желеви").path }]);
    expect(await row("Петрови")).toBeTruthy();
  });

  it("cancelling the delete dialog keeps the tree", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/");

    await chooseAction("Желеви", "Изтрий");
    const dialog = within(await screen.findByRole("dialog", { name: "Изтриване на дърво" }));
    await user.click(dialog.getByRole("button", { name: "Отказ" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(backend.callsTo("trash_tree")).toEqual([]);
    expect(await row("Желеви")).toBeTruthy();
  });

  it("removes a tree from the list and shows it in its folder", async () => {
    const backend = new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/");

    await chooseAction("Желеви", "Покажи в папката");
    await waitFor(() =>
      expect(backend.callsTo("reveal_tree")).toEqual([{ path: treeItem("Желеви").path }]),
    );

    await chooseAction("Желеви", "Премахни от списъка");
    expect(await screen.findByText("Все още нямаш дървета.")).toBeVisible();
    expect(backend.callsTo("forget_tree")).toEqual([{ path: treeItem("Желеви").path }]);
  });
});
