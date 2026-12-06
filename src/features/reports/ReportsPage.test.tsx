import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { DateValue } from "../../lib/dates";
import {
  DEFAULT_FOLDER,
  FakeBackend,
  eventData,
  familyData,
  personData,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

const inYear = (year: number): DateValue => ({ kind: "plain", start: { year } });
const DESKTOP = "C:\\Users\\me\\Desktop";

function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [ivan, elena, maria, anna] = backend.addPeople(
    personData("Иван", "Петров", {
      sex: "male",
      events: [eventData("birth", inYear(1890)), eventData("death", inYear(1960))],
    }),
    personData("Елена", "Петрова", { sex: "female" }),
    personData("Мария", "Колева", { sex: "female" }),
    personData("Анна", "Петрова", { sex: "female" }),
  ) as [number, number, number, number];
  const [first, second] = backend.addFamilies(
    familyData(ivan, elena, [anna], {
      kind: "marriage",
      events: [eventData("church_marriage", inYear(1919))],
    }),
    familyData(ivan, maria, [], {
      kind: "marriage",
      events: [eventData("church_marriage", inYear(1925))],
    }),
  ) as [number, number];
  backend.mainPerson = ivan;
  return { backend, ids: { ivan, elena, maria, anna, first, second } };
}

/** What was saved, with the PDF as text. */
function savedReports(backend: FakeBackend) {
  return backend.callsTo("save_export").map(({ path, data }) => ({
    path,
    start: atob(data as string).slice(0, 5),
  }));
}

function saveDialog(backend: FakeBackend, index = 0) {
  return backend.callsTo("plugin:dialog|save")[index] as {
    options: { defaultPath: string; filters: { extensions: string[] }[] };
  };
}

describe("reports", () => {
  it("saves the profile of a person from the profile page and opens it", async () => {
    const { backend, ids } = openTree();
    const user = userEvent.setup();
    renderApp(`/people/${ids.ivan}`);

    await user.click(await screen.findByRole("link", { name: "Отчет в PDF" }));
    expect(await screen.findByRole("heading", { name: "Отчети" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Профил" })).toBeChecked();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Човек" })).toHaveValue("Иван Петров (1890–1960)"),
    );

    backend.dialogResult = `${DESKTOP}\\Иван.pdf`;
    await user.click(screen.getByRole("button", { name: "Запази PDF…" }));
    expect(
      await screen.findByText(`Отчетът е записан в ${DESKTOP}\\Иван.pdf.`, {}, { timeout: 15_000 }),
    ).toBeInTheDocument();
    expect(backend.callsTo("report_profile")).toEqual([{ personId: ids.ivan }]);
    expect(savedReports(backend)).toEqual([{ path: `${DESKTOP}\\Иван.pdf`, start: "%PDF-" }]);
    expect(saveDialog(backend).options.defaultPath).toBe(
      `${DEFAULT_FOLDER}\\Желеви - Иван Петров.pdf`,
    );
    expect(saveDialog(backend).options.filters[0]?.extensions).toEqual(["pdf"]);

    await user.click(screen.getByRole("button", { name: "Отвори" }));
    await waitFor(() =>
      expect(backend.callsTo("open_export")).toEqual([{ path: `${DESKTOP}\\Иван.pdf` }]),
    );
  }, 30_000);

  it("makes the family group sheet of a chosen couple and the ancestors of the main person", async () => {
    const { backend, ids } = openTree();
    const user = userEvent.setup();
    renderApp("/reports");

    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Човек" })).toHaveValue("Иван Петров (1890–1960)"),
    );
    await user.click(screen.getByRole("radio", { name: "Семеен лист" }));
    const couple = await screen.findByLabelText("Двойка", { selector: "input" });
    expect(couple).toHaveValue("С Елена Петрова (1919)");
    await user.click(couple);
    await user.click(await screen.findByRole("option", { name: "С Мария Колева (1925)" }));

    backend.dialogResult = `${DESKTOP}\\лист.pdf`;
    await user.click(screen.getByRole("button", { name: "Запази PDF…" }));
    await waitFor(() => expect(savedReports(backend)).toHaveLength(1), { timeout: 15_000 });
    expect(backend.callsTo("report_family")).toEqual([{ familyId: ids.second }]);
    expect(saveDialog(backend).options.defaultPath).toBe(
      `${DEFAULT_FOLDER}\\Желеви - семеен лист на Иван Петров.pdf`,
    );

    // Cancelling the dialog makes nothing.
    await user.click(screen.getByRole("radio", { name: "Предци" }));
    const generations = screen.getByRole("textbox", { name: "Поколения" });
    expect(generations).toHaveValue("4");
    await user.clear(generations);
    await user.type(generations, "6");
    backend.dialogResult = null;
    await user.click(screen.getByRole("button", { name: "Запази PDF…" }));
    await waitFor(() => expect(backend.callsTo("plugin:dialog|save")).toHaveLength(2));
    expect(backend.callsTo("report_ancestors")).toEqual([]);
    expect(saveDialog(backend, 1).options.defaultPath).toBe(
      `${DEFAULT_FOLDER}\\Желеви - предци на Иван Петров.pdf`,
    );

    backend.dialogResult = `${DESKTOP}\\предци.pdf`;
    await user.click(screen.getByRole("button", { name: "Запази PDF…" }));
    await waitFor(() => expect(savedReports(backend)).toHaveLength(2), { timeout: 15_000 });
    expect(backend.callsTo("report_ancestors")).toEqual([{ personId: ids.ivan, generations: 6 }]);

    await user.click(screen.getByRole("radio", { name: "Потомци" }));
    expect(screen.getByRole("textbox", { name: "Поколения" })).toHaveValue("3");
  }, 60_000);

  it("says when the person has no couples for a family group sheet", async () => {
    const { ids } = openTree();
    const user = userEvent.setup();
    renderApp(`/reports?kind=family&person=${ids.anna}`);

    expect(await screen.findByText("Човекът няма двойки.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Запази PDF…" }));
    const alerts = screen.getAllByText("Човекът няма двойки.");
    expect(alerts).toHaveLength(2);
    expect(within(screen.getByRole("main")).queryByText(/Отчетът е записан/)).toBeNull();
  });
});
