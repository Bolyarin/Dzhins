import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DEFAULT_FOLDER, FakeBackend, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

describe("GEDCOM export of the open tree", () => {
  it("exports with the chosen format and options and shows what was written", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    backend.dialogResult = "C:\\Users\\me\\Desktop\\Желеви.gdz";
    backend.exportReport = {
      people: 1250,
      families: 400,
      sources: 12,
      repositories: 2,
      media: 300,
      files: 300,
      livingLimited: 37,
    };
    renderApp("/people");

    await user.click(await screen.findByRole("button", { name: "Експорт (GEDCOM)" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Експорт (GEDCOM)" }));
    expect(dialog.getByRole("radio", { name: "GEDCOM 5.5.1 (.ged)" })).toBeChecked();
    await user.click(dialog.getByRole("radio", { name: "GEDZIP (.gdz)" }));
    await user.click(dialog.getByText("Само имена"));
    await user.click(dialog.getByRole("checkbox", { name: "Бележки" }));
    await user.click(dialog.getByRole("button", { name: "Изнеси…" }));

    await waitFor(() =>
      expect(backend.callsTo("export_gedcom")).toEqual([
        {
          path: "C:\\Users\\me\\Desktop\\Желеви.gdz",
          options: {
            format: "gedzip",
            living: "namesOnly",
            notes: false,
            sources: true,
            media: true,
            language: "bg",
            branch: null,
            people: null,
          },
        },
      ]),
    );
    const save = backend.callsTo("plugin:dialog|save")[0] as {
      options: { defaultPath: string; filters: { extensions: string[] }[] };
    };
    expect(save.options.defaultPath).toBe(`${DEFAULT_FOLDER}\\Желеви.gdz`);
    expect(save.options.filters[0]?.extensions).toEqual(["gdz"]);

    expect(
      await dialog.findByText("Записано в C:\\Users\\me\\Desktop\\Желеви.gdz"),
    ).toBeInTheDocument();
    expect(dialog.getByText("1250")).toBeInTheDocument();
    expect(dialog.getByText("файлове в пакета")).toBeInTheDocument();
    expect(dialog.getByText("37 живи души са изнесени само с имената.")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Покажи във файловете" }));
    await waitFor(() =>
      expect(backend.callsTo("reveal_tree")).toEqual([
        { path: "C:\\Users\\me\\Desktop\\Желеви.gdz" },
      ]),
    );
    await user.click(dialog.getByRole("button", { name: "Затвори" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("exports only a branch, from the main person by default", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    const [ivan] = backend.addPeople(
      personData("Иван", "Петров"),
      personData("Мария", "Петрова"),
    ) as [number];
    backend.mainPerson = ivan;
    backend.dialogResult = "C:\\Users\\me\\Desktop\\клон.ged";
    renderApp("/people");

    await user.click(await screen.findByRole("button", { name: "Експорт (GEDCOM)" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Експорт (GEDCOM)" }));
    expect(dialog.queryByLabelText("От човек")).toBeNull();
    await user.click(dialog.getByRole("checkbox", { name: "Само клон" }));
    const person = await dialog.findByLabelText("От човек");
    await waitFor(() => expect(person).toHaveValue("Иван Петров"));
    await user.click(dialog.getByText("Предци"));
    await user.type(dialog.getByRole("textbox", { name: "Поколения" }), "3");
    await user.click(dialog.getByRole("checkbox", { name: "Със съпрузите и партньорите" }));
    await user.click(dialog.getByRole("button", { name: "Изнеси…" }));

    await waitFor(() =>
      expect(backend.callsTo("export_gedcom")).toEqual([
        {
          path: "C:\\Users\\me\\Desktop\\клон.ged",
          options: expect.objectContaining({
            branch: { person: ivan, kind: "ancestors", generations: 3, partners: false },
          }) as unknown,
        },
      ]),
    );
    const save = backend.callsTo("plugin:dialog|save")[0] as {
      options: { defaultPath: string };
    };
    expect(save.options.defaultPath).toBe(`${DEFAULT_FOLDER}\\Желеви - предци на Иван Петров.ged`);

    expect(await screen.findByText(/Записано в/)).toBeInTheDocument();
  });

  it("asks for a person for the branch", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    backend.addPeople(personData("Иван", "Петров"));
    renderApp("/people");

    await user.click(await screen.findByRole("button", { name: "Експорт (GEDCOM)" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Експорт (GEDCOM)" }));
    await user.click(dialog.getByRole("checkbox", { name: "Само клон" }));
    await dialog.findByLabelText("От човек");
    await user.click(dialog.getByRole("button", { name: "Изнеси…" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Изберете човек за клона.");
    expect(backend.callsTo("plugin:dialog|save")).toEqual([]);
  });

  it("does nothing when the save dialog is cancelled", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/people");
    await user.click(await screen.findByRole("button", { name: "Експорт (GEDCOM)" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Експорт (GEDCOM)" }));
    await user.click(dialog.getByRole("button", { name: "Изнеси…" }));
    await waitFor(() => expect(backend.callsTo("plugin:dialog|save")).toHaveLength(1));
    expect(backend.callsTo("export_gedcom")).toEqual([]);
    expect(dialog.getByRole("button", { name: "Изнеси…" })).toBeEnabled();
  });

  it("shows why the export failed", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    backend.dialogResult = "E:\\Желеви.ged";
    backend.failNext("export_gedcom", "io", "the disk is full");
    renderApp("/people");
    await user.click(await screen.findByRole("button", { name: "Експорт (GEDCOM)" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Експорт (GEDCOM)" }));
    await user.click(dialog.getByRole("button", { name: "Изнеси…" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("the disk is full");
  });

  it("is not offered without an open tree", async () => {
    new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/");
    await screen.findByText("Желеви");
    expect(screen.queryByRole("button", { name: "Експорт (GEDCOM)" })).not.toBeInTheDocument();
  });
});
