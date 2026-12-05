import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOLDER,
  FakeBackend,
  gedcomPreview,
  importReport,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

const FILE = "C:\\Users\\me\\Downloads\\Желеви.ged";

describe("GEDCOM import on the start screen", () => {
  it("shows the preview, imports into a new tree and shows the report", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Петрови")]).install();
    backend.dialogResult = FILE;
    backend.gedcomPreview = gedcomPreview({
      patronymicCandidates: 12,
      patronymicSuggested: true,
      patronymicExamples: [{ given: "Иван", patronymic: "Петров", surname: "Желев" }],
    });
    backend.importReport = importReport({
      missingFiles: [
        { file: "https://www.myheritage.com/photo.jpg", online: true },
        { file: "C:\\Снимки\\баба.jpg", online: false },
      ],
      warnings: [{ kind: "date", line: 42, text: "по време на войната" }],
      moreWarnings: 2,
    });
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Импорт (GEDCOM)" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Импорт от GEDCOM" }));
    expect(
      await dialog.findByText("GEDCOM 5.5.1 · създаден с MyHeritage Family Tree Builder"),
    ).toBeInTheDocument();
    expect(dialog.getByText("120")).toBeInTheDocument();
    const patronymic = dialog.getByRole("checkbox", { name: "Второто име е презиме" });
    expect(patronymic).toBeChecked();
    expect(dialog.getByText("Иван Петров Желев: име „Иван“, презиме „Петров“")).toBeInTheDocument();
    const name = dialog.getByRole("textbox", { name: /Име на новото дърво/ });
    expect(name).toHaveValue("Желеви");
    await user.click(patronymic);
    await user.click(dialog.getByRole("button", { name: "Внеси" }));

    await waitFor(() =>
      expect(backend.callsTo("import_gedcom")).toEqual([
        {
          path: FILE,
          folder: DEFAULT_FOLDER,
          name: "Желеви",
          options: { encoding: "utf8", splitPatronymic: false, language: "bg" },
        },
      ]),
    );
    expect(backend.open?.name).toBe("Желеви");

    const report = within(
      await screen.findByRole("dialog", { name: "Импортът в „Желеви“ завърши" }),
    );
    expect(report.getByText("Липсващи файлове (2)")).toBeInTheDocument();
    expect(report.getByText(/адрес в интернет/)).toBeInTheDocument();
    expect(report.getByText("Предупреждения (3)")).toBeInTheDocument();
    expect(
      report.getByText(
        "Ред 42: неразпозната дата „по време на войната“ е записана като свободен текст.",
      ),
    ).toBeInTheDocument();
    expect(report.getByText("…и още 2")).toBeInTheDocument();
    await user.click(report.getByRole("button", { name: "Затвори" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("reads the file again with another character set", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend().install();
    backend.dialogResult = FILE;
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Импорт (GEDCOM)" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Импорт от GEDCOM" }));
    await dialog.findByText("120");
    await user.click(dialog.getByLabelText("Кодировка"));
    await user.click(await screen.findByRole("option", { name: "Windows-1251 (кирилица)" }));
    expect(
      await dialog.findByText("Някои знаци не се разчитат с тази кодировка. Опитай друга."),
    ).toBeInTheDocument();
    expect(backend.callsTo("gedcom_preview").at(-1)).toEqual({
      path: FILE,
      encoding: "windows1251",
    });
  });

  it("explains a file that is not GEDCOM", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend().install();
    backend.dialogResult = "C:\\a.zip";
    backend.failNext("gedcom_preview", "notGedcom", "there is no .ged file in the archive");
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Импорт (GEDCOM)" }));
    expect(
      await screen.findByText("Файлът не е GEDCOM: there is no .ged file in the archive"),
    ).toBeInTheDocument();
  });

  it("does nothing when the file dialog is cancelled", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend().install();
    renderApp("/");
    await user.click(await screen.findByRole("button", { name: "Импорт (GEDCOM)" }));
    await waitFor(() => expect(backend.callsTo("plugin:dialog|open")).toHaveLength(1));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(backend.callsTo("gedcom_preview")).toEqual([]);
  });
});
