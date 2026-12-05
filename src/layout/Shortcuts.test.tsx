import { act, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DEFAULT_FOLDER, FakeBackend, treeItem } from "../test/fakeBackend";
import { renderApp } from "../test/renderApp";

const active = (name: string) => screen.getByRole("link", { name });

describe("keyboard shortcuts", () => {
  it("open the views, a new person, the export and the settings", async () => {
    const user = userEvent.setup();
    new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/people");
    await screen.findByRole("heading", { name: "Хора" });

    await user.keyboard("{Control>}2{/Control}");
    await waitFor(() => expect(active("Предци")).toHaveAttribute("data-active", "true"));
    await user.keyboard("{Control>}0{/Control}");
    await waitFor(() => expect(active("Източници")).toHaveAttribute("data-active", "true"));

    await user.keyboard("{Control>}n{/Control}");
    expect(await screen.findByRole("dialog", { name: "Нов човек" })).toBeInTheDocument();
    expect(active("Хора")).toHaveAttribute("data-active", "true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.keyboard("{Control>}e{/Control}");
    expect(await screen.findByRole("dialog", { name: "Експорт (GEDCOM)" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.keyboard("{Control>}[Comma]{/Control}");
    expect(await screen.findByRole("heading", { name: "Настройки" })).toBeInTheDocument();
  });

  it("leave text fields alone, except search", async () => {
    const user = userEvent.setup();
    new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/people");
    const search = await screen.findByRole("textbox", { name: "Търсене на хора" });
    await user.click(search);
    await user.keyboard("{Control>}2{/Control}");
    expect(active("Хора")).toHaveAttribute("data-active", "true");

    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("textbox", { name: "Търси човек по име…" })).toBeInTheDocument();
  });

  it("need an open tree, except the settings", async () => {
    const user = userEvent.setup();
    new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/");
    await screen.findByText("Желеви");
    await user.keyboard("{Control>}1{/Control}");
    await user.keyboard("{Control>}n{/Control}");
    expect(screen.getByRole("heading", { name: "Твоите родословни дървета" })).toBeInTheDocument();
    await user.keyboard("{Control>}[Comma]{/Control}");
    expect(await screen.findByRole("heading", { name: "Настройки" })).toBeInTheDocument();
  });
});

describe("opening a .dzhins with a double click", () => {
  const file = `${DEFAULT_FOLDER}\\Желеви.dzhins`;

  it("opens the file the app was started with", async () => {
    const backend = new FakeBackend([treeItem("Желеви")]).install();
    backend.launchFile = file;
    renderApp("/");
    await waitFor(() => expect(backend.callsTo("open_tree")).toEqual([{ path: file }]));
    await waitFor(() => expect(active("Семеен изглед")).toHaveAttribute("data-active", "true"));
    expect(backend.callsTo("take_launch_file")).toHaveLength(1);
  });

  it("opens a file sent while the app runs", async () => {
    const backend = new FakeBackend([treeItem("Желеви"), treeItem("Петрови")]).install();
    renderApp("/");
    await screen.findByText("Петрови");
    await waitFor(() => expect(backend.callsTo("take_launch_file")).toHaveLength(1));
    await act(() => emit("open-tree-file", `${DEFAULT_FOLDER}\\Петрови.dzhins`));
    await waitFor(() =>
      expect(backend.callsTo("open_tree")).toEqual([{ path: `${DEFAULT_FOLDER}\\Петрови.dzhins` }]),
    );
    expect(await screen.findByText("Петрови", { selector: "[title]" })).toBeInTheDocument();
  });

  it("says why a file could not be opened", async () => {
    const backend = new FakeBackend([treeItem("Желеви")]).install();
    backend.launchFile = "E:\\липсва.dzhins";
    backend.failNext("open_tree", "notFound", "the file does not exist");
    renderApp("/");
    expect(await screen.findByText("E:\\липсва.dzhins")).toBeInTheDocument();
  });
});
