import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { PersonData } from "../../api/people";
import { FakeBackend, eventData, personData, sourceData, treeItem } from "../../test/fakeBackend";
import { fill } from "../../test/fill";
import { renderApp } from "../../test/renderApp";

function openTree(...people: PersonData[]) {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [register] = backend.addSources(sourceData("Регистър за ражданията")) as [number];
  backend.addPeople(...people);
  return { backend, register };
}

async function editorFor(name: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("cell", { name }));
  await user.click(await screen.findByRole("button", { name: "Редактирай" }));
  return within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
}

describe("citations and notes in the person form", () => {
  it("cites a new source on an event by typing its title", async () => {
    const user = userEvent.setup();
    const { backend } = openTree(
      personData("Иван", "Петров", {
        events: [eventData("birth", { kind: "plain", start: { year: 1890 } })],
      }),
    );
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    const birth = within(await dialog.findByRole("group", { name: "Раждане" }));
    await user.click(birth.getByRole("button", { name: "Източници" }));
    await user.click(birth.getByRole("button", { name: "Добави източник" }));
    const citation = within(birth.getByRole("group", { name: "Цитат" }));
    await fill(user, citation.getByRole("textbox", { name: "Източник" }), "Кръщелно свидетелство");
    expect(citation.getByText("Нов източник. Ще се добави при запис.")).toBeVisible();
    await fill(user, citation.getByRole("textbox", { name: "Страница" }), "№ 7");
    await user.click(citation.getByLabelText("Надеждност"));
    await user.click(await screen.findByRole("option", { name: "първичен източник" }));
    await user.click(citation.getByRole("button", { name: "Още: дата и бележка" }));
    await fill(user, citation.getByRole("textbox", { name: "Бележка" }), "кръстник Петко");
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("update_person")).toHaveLength(1));
    const saved = backend.callsTo("update_person")[0]?.person as PersonData;
    expect(saved.events[0]?.citations).toEqual([
      {
        id: null,
        source: { new: "Кръщелно свидетелство" },
        page: "№ 7",
        date: null,
        reliability: 3,
        note: "кръстник Петко",
      },
    ]);
    expect([...backend.sources.values()].map((s) => s.title)).toContain("Кръщелно свидетелство");
  });

  it("cites an existing source for the person and for the name", async () => {
    const user = userEvent.setup();
    const { backend, register } = openTree(personData("Иван", "Петров"));
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    // The person as a whole.
    await user.click(
      dialog.getAllByRole("button", { name: "Добави източник" }).at(-1) as HTMLElement,
    );
    let citations = dialog.getAllByRole("group", { name: "Цитат" });
    await fill(
      user,
      within(citations[0] as HTMLElement).getByRole("textbox", { name: "Източник" }),
      "razhdan",
    );
    expect(await screen.findByRole("option", { name: /Регистър за ражданията/ })).toBeVisible();
    await user.clear(
      within(citations[0] as HTMLElement).getByRole("textbox", { name: "Източник" }),
    );
    await fill(
      user,
      within(citations[0] as HTMLElement).getByRole("textbox", { name: "Източник" }),
      "регистър",
    );
    await user.click(await screen.findByRole("option", { name: /Регистър за ражданията/ }));
    // The main name.
    await user.click(dialog.getByRole("button", { name: "Източници на името" }));
    await user.click(dialog.getAllByRole("button", { name: "Добави източник" })[0] as HTMLElement);
    citations = dialog.getAllByRole("group", { name: "Цитат" });
    await fill(
      user,
      within(citations[0] as HTMLElement).getByRole("textbox", { name: "Източник" }),
      "Регистър за ражданията",
    );
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("update_person")).toHaveLength(1));
    const saved = backend.callsTo("update_person")[0]?.person as PersonData;
    expect(saved.citations).toEqual([expect.objectContaining({ source: { id: register } })]);
    // A typed title that is exactly an existing source is that source.
    expect(saved.nameCitations).toEqual([expect.objectContaining({ source: { id: register } })]);
  });

  it("leaves out a citation without a source", async () => {
    const user = userEvent.setup();
    const { backend } = openTree(personData("Иван", "Петров"));
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    await user.click(
      dialog.getAllByRole("button", { name: "Добави източник" }).at(-1) as HTMLElement,
    );
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(backend.callsTo("update_person")).toHaveLength(1));
    expect((backend.callsTo("update_person")[0]?.person as PersonData).citations).toEqual([]);
  });

  it("shows a saved note in the editor with its formatting and keeps it on save", async () => {
    const user = userEvent.setup();
    const { backend } = openTree(
      personData("Иван", "Петров", { note: "<p>Учител в <strong>Баня</strong></p>" }),
    );
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    const note = await dialog.findByRole("textbox", { name: "Бележка" });
    expect(within(note).getByText("Баня").tagName).toBe("STRONG");
    expect(dialog.getByRole("button", { name: "Удебелен" })).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(backend.callsTo("update_person")).toHaveLength(1));
    expect((backend.callsTo("update_person")[0]?.person as PersonData).note).toBe(
      "<p>Учител в <strong>Баня</strong></p>",
    );
  });
});
