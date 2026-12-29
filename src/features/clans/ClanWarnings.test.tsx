import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Sex } from "../../api/people";
import { FakeBackend, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

/** Петър has the clan "Желеви", his son Иван and Иван's son Димо inherit it. Мария is Иван's mother. */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const person = (given: string, surname: string, sex: Sex) => personData(given, surname, { sex });
  const [petar, maria, ivan, dimo] = backend.addPeople(
    person("Петър", "Желев", "male"),
    person("Мария", "Желева", "female"),
    person("Иван", "Желев", "male"),
    person("Димо", "Желев", "male"),
  ) as [number, number, number, number];
  const [family] = backend.addFamilies(
    familyData(petar, maria, [ivan]),
    familyData(ivan, null, [dimo]),
  ) as [number];
  return { backend, petar, maria, ivan, dimo, family };
}

/** What is stored about the clans of a person: given by hand (true) or taken away (false). */
const marksOf = (backend: FakeBackend, person: number) =>
  [...backend.clanMarks].filter(([key]) => key.startsWith(`${person}:`)).map(([, mark]) => mark);

const WARN_LINKS = /^2 души имат джинс през връзките, които се махат\./;

async function openEditor(name: string) {
  const user = userEvent.setup();
  renderApp("/people");
  await user.click(await screen.findByRole("cell", { name }));
  await user.click(await screen.findByRole("button", { name: "Семейство" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
  await dialog.findByText("Родители");
  return { user, dialog };
}

async function openCouple(name: string) {
  const { user, dialog } = await openEditor(name);
  await user.click(dialog.getByRole("button", { name: "Редактирай семейството" }));
  await dialog.findByText("Събития на двойката");
  return { user, dialog };
}

describe("the clan of a child in the couple form", () => {
  it("is offered for the father only, and says what automatic means", async () => {
    const { backend, petar, ivan, dimo, family } = openTree();
    backend.addClans({ name: "Желеви", people: [petar] });
    const { user, dialog } = await openCouple("Петър Желев");

    const child = within(dialog.getByRole("group", { name: "Иван Желев" }));
    const inherits = await child.findByLabelText("Наследява джинса от Петър Желев");
    expect(inherits).toHaveValue("автоматично (да)");
    expect(child.queryByLabelText("Наследява джинса от Мария Желева")).toBeNull();

    await user.click(child.getByLabelText("Връзка с Петър Желев"));
    await user.click(await screen.findByRole("option", { name: "осиновено" }));
    expect(inherits).toHaveValue("автоматично (не)");
    await user.click(inherits);
    await user.click(await screen.findByRole("option", { name: "да" }));
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await dialog.findByText("Родители");
    expect(backend.families.get(family)?.children[0]).toMatchObject({
      relation1: "adopted",
      inherit1: "on",
      inherit2: "auto",
    });
    expect(backend.clansOf(ivan)).toEqual(["Желеви"]);
    expect(backend.clansOf(dimo)).toEqual(["Желеви"]);
  });

  it("is left out while the tree has no clans", async () => {
    openTree();
    const { dialog } = await openCouple("Петър Желев");
    expect(dialog.getByLabelText("Връзка с Петър Желев")).toBeVisible();
    expect(dialog.queryByLabelText(/Наследява джинса/)).toBeNull();
  });

  it("goes back to automatic with another father", async () => {
    const { backend, petar, family } = openTree();
    backend.addClans({ name: "Желеви", people: [petar] });
    backend.families.get(family)!.children[0]!.inherit1 = "off";
    backend.addPeople(personData("Стоян", "Колев", { sex: "male" }));
    const { user, dialog } = await openCouple("Петър Желев");
    expect(await dialog.findByLabelText("Наследява джинса от Петър Желев")).toHaveValue("не");

    const partner = dialog.getByRole("textbox", { name: "Партньор 1" });
    await user.clear(partner);
    await user.type(partner, "Стоян");
    await user.click(await screen.findByRole("option", { name: /Стоян Колев/ }));
    expect(await dialog.findByLabelText("Наследява джинса от Стоян Колев")).toHaveValue(
      "автоматично (да)",
    );
  });
});

describe("the warning about clans", () => {
  it("comes before a couple is saved without a child; cancelling keeps the form", async () => {
    const { backend, petar, ivan, dimo } = openTree();
    backend.addClans({ name: "Желеви", people: [petar] });
    const { user, dialog } = await openCouple("Петър Желев");
    await user.click(dialog.getByRole("button", { name: "Махни Иван Желев от семейството" }));
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    expect(await dialog.findByText("Запазване на семейството")).toBeVisible();
    expect(dialog.getByText(WARN_LINKS)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Отказ" }));
    expect(await dialog.findByText("Събития на двойката")).toBeVisible();
    expect(dialog.queryByRole("group", { name: "Иван Желев" })).toBeNull();
    expect(backend.callsTo("update_family")).toHaveLength(0);

    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await dialog.findByText("Запазване на семейството");
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await dialog.findByText("Родители");
    expect(marksOf(backend, ivan)).toEqual([true]);
    expect(backend.clansOf(dimo)).toEqual(["Желеви"]);
  });

  it("does not come when nobody loses a clan", async () => {
    const { backend, petar } = openTree();
    backend.addClans({ name: "Желеви", people: [petar] });
    const { user, dialog } = await openCouple("Петър Желев");
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await dialog.findByText("Родители");
    expect(backend.callsTo("preview_update_family")).toHaveLength(1);
    expect(backend.callsTo("update_family")).toHaveLength(1);
  });

  it("stays in the form when the check before saving fails", async () => {
    const { backend } = openTree();
    const { user, dialog } = await openCouple("Петър Желев");
    backend.failNext("preview_update_family", "database");
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    expect(await dialog.findByRole("alert")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Запази" })).toBeEnabled();
    expect(backend.callsTo("update_family")).toHaveLength(0);
  });

  it("comes before a couple is deleted", async () => {
    const { backend, petar, ivan } = openTree();
    backend.addClans({ name: "Желеви", people: [petar] });
    const { user, dialog } = await openCouple("Петър Желев");
    await user.click(dialog.getByRole("button", { name: "Изтрий семейството" }));
    expect(await dialog.findByText(WARN_LINKS)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Изтрий" }));
    await dialog.findByText("Родители");
    expect(backend.clansOf(ivan)).toEqual(["Желеви"]);
  });

  it("comes before a person is deleted; one undo brings everything back", async () => {
    const { backend, petar, ivan, dimo } = openTree();
    backend.addClans({ name: "Желеви", people: [petar] });
    const { user, dialog } = await openEditor("Петър Желев");
    await user.click(dialog.getByRole("tab", { name: "Основни данни" }));
    await user.click(dialog.getByRole("button", { name: "Изтрий" }));
    expect(
      await dialog.findByText(/^2 души имат джинс през Петър Желев\. Децата му/),
    ).toBeVisible();

    await user.click(dialog.getByRole("button", { name: "Отказ" }));
    await user.click(await dialog.findByRole("button", { name: "Изтрий" }));
    await dialog.findByText(/^2 души имат джинс/);
    await user.click(dialog.getByRole("button", { name: "Изтрий" }));
    await waitFor(() => expect(backend.people.has(petar)).toBe(false));
    expect(marksOf(backend, ivan)).toEqual([true]);

    await user.click(await screen.findByRole("button", { name: /^Отмени: изтриване/ }));
    await waitFor(() => expect(backend.people.has(petar)).toBe(true));
    expect(marksOf(backend, ivan)).toEqual([]);
    expect(backend.clansOf(dimo)).toEqual(["Желеви"]);
  });

  it("blocks deleting when the check fails", async () => {
    const { backend } = openTree();
    const { user, dialog } = await openEditor("Петър Желев");
    await user.click(dialog.getByRole("tab", { name: "Основни данни" }));
    backend.failNext("preview_delete_person", "database");
    await user.click(dialog.getByRole("button", { name: "Изтрий" }));
    expect(await dialog.findByText("Не може да се провери кой ще загуби джинс.")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Изтрий" })).toBeDisabled();
    expect(dialog.getByRole("button", { name: "Отказ" })).toBeEnabled();
  });
});
