import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DEFAULT_FOLDER, FakeBackend } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { generationSettings } from "../charts/generations";
import { treeFolderSetting } from "../trees/treeFolder";

describe("app settings", () => {
  it("has Back to the start screen when no tree is open, and menu views have none", async () => {
    const user = userEvent.setup();
    new FakeBackend([]).install();
    renderApp("/settings");

    await user.click(await screen.findByRole("button", { name: "Назад" }));
    await user.click(await screen.findByRole("button", { name: "Ново дърво" }));
    expect(screen.queryByRole("button", { name: "Назад" })).not.toBeInTheDocument();
  });

  it("set how many generations the charts show", async () => {
    const user = userEvent.setup();
    new FakeBackend([]).install();
    renderApp("/settings");

    const ancestors = await screen.findByLabelText("Предци", { selector: "input" });
    expect(ancestors).toHaveValue("4");
    await user.click(ancestors);
    await user.click(await screen.findByRole("option", { name: "6" }));
    expect(generationSettings.ancestors.get()).toBe(6);
    expect(generationSettings.descendants.get()).toBe(4);
  });

  it("choose the folder for new and imported trees", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([]).install();
    renderApp("/settings");

    expect(await screen.findByText(`${DEFAULT_FOLDER} (по подразбиране)`)).toBeInTheDocument();
    backend.dialogResult = "D:\\Родове";
    await user.click(screen.getByRole("button", { name: "Избери папка…" }));
    await waitFor(() => expect(treeFolderSetting.get()).toBe("D:\\Родове"));
    expect(screen.getByText("D:\\Родове")).toBeInTheDocument();

    // A new tree goes there.
    await user.click(screen.getByRole("link", { name: "Дървета" }));
    await user.click(await screen.findByRole("button", { name: "Ново дърво" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Ново дърво" }));
    await waitFor(() => expect(dialog.getByDisplayValue("D:\\Родове")).toBeInTheDocument());

    await user.click(dialog.getByRole("button", { name: "Отказ" }));
    await user.click(screen.getByRole("link", { name: "Настройки" }));
    await user.click(await screen.findByRole("button", { name: "По подразбиране" }));
    expect(treeFolderSetting.get()).toBeNull();
    expect(await screen.findByText(`${DEFAULT_FOLDER} (по подразбиране)`)).toBeInTheDocument();
  });

  it("list the keyboard shortcuts", async () => {
    new FakeBackend([]).install();
    renderApp("/settings");
    const table = within(await screen.findByRole("table", { name: "Клавишни комбинации" }));
    expect(table.getByRole("row", { name: /Нов човек/ })).toHaveTextContent(/Ctrl \+ N/);
    expect(table.getByRole("row", { name: /Повтаряне/ })).toHaveTextContent(
      /Ctrl \+ Y \/ Ctrl \+ Shift \+ Z/,
    );
  });
});
