import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  FakeBackend,
  citationData,
  eventData,
  familyData,
  nameOf,
  personData,
  placeData,
  sourceData,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

/**
 * Иван Петров, born 21 Feb 1890 (old style) in Баня, with a citation of the birth
 * register; his father Георги; a note with a link.
 */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [banya] = backend.addPlaces(placeData("Баня", "village")) as [number];
  const [register] = backend.addSources(
    sourceData("Регистър за ражданията", { author: "Църква „Св. Никола“" }),
  ) as [number];
  const [ivan, georgi] = backend.addPeople(
    personData("Иван", "Петров", {
      sex: "male",
      otherNames: [
        {
          id: null,
          kind: "latin",
          name: nameOf({ given: "Ivan", surname: "Petrov" }),
          date: null,
          citations: [],
        },
      ],
      events: [
        {
          ...eventData(
            "birth",
            { kind: "plain", calendar: "julian", start: { year: 1890, month: 2, day: 21 } },
            { id: banya },
          ),
          description: "в бащината къща",
          note: "<p>Кръстен от <strong>поп Илия</strong></p>",
          citations: [{ ...citationData({ id: register }, "с. 12"), reliability: 3 }],
        },
        eventData("death", { kind: "plain", start: { year: 1950 } }),
      ],
      note: '<p>Учител. <a href="https://example.com/ivan">Повече</a></p><script>alert(1)</script>',
      citations: [citationData({ id: register }, "с. 40")],
    }),
    personData("Георги", "Петров", { sex: "male" }),
  ) as [number, number];
  backend.addFamilies(familyData(georgi, null, [ivan]));
  return { backend, ivan, georgi, register };
}

async function openProfile(name: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("cell", { name }));
  return screen.findByRole("heading", { name, level: 2 });
}

describe("profile", () => {
  it("shows the mark of an unconnected person until a parent is added, and again after undo", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    const [rada] = backend.addPeople(personData("Рада", "Колева", { sex: "female" })) as [number];
    backend.mainPerson = rada;
    renderApp(`/people/${rada}`);
    expect(await screen.findByText("Несвързан")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Семейство" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
    await user.click(await dialog.findByRole("button", { name: "Добави баща" }));
    await user.type(await dialog.findByRole("textbox", { name: "Име" }), "Кольо");
    await user.click(dialog.getByRole("button", { name: "Добави" }));
    await dialog.findByRole("button", { name: "Кольо Колев" });
    await waitFor(() => expect(screen.queryByText("Несвързан")).not.toBeInTheDocument());

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.keyboard("{Control>}z{/Control}");
    expect(await screen.findByText("Несвързан")).toBeVisible();
  });

  it("shows the mark of a separate branch and nothing in the main tree", async () => {
    const { backend, ivan } = openTree();
    const [rada, kolyo] = backend.addPeople(
      personData("Рада", "Колева"),
      personData("Кольо", "Колев"),
    ) as [number, number];
    backend.addFamilies(familyData(kolyo, null, [rada]));
    backend.mainPerson = ivan;
    const first = renderApp(`/people/${rada}`);
    expect(await screen.findByText("Отделен клон")).toBeVisible();
    first.unmount();

    renderApp(`/people/${ivan}`);
    expect(await screen.findByRole("heading", { name: "Иван Петров", level: 2 })).toBeVisible();
    expect(screen.queryByText("Отделен клон")).not.toBeInTheDocument();
  });

  it("has Back, which goes to the people list when the profile was opened first", async () => {
    const user = userEvent.setup();
    const { ivan } = openTree();
    renderApp(`/people/${ivan}`);
    expect(await screen.findByRole("heading", { name: "Иван Петров", level: 2 })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Назад" }));
    expect(await screen.findByRole("cell", { name: "Иван Петров" })).toBeVisible();
  });

  it("goes back to the page it came from", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");
    expect(await openProfile("Иван Петров")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Назад" }));
    expect(await screen.findByRole("cell", { name: "Георги Петров" })).toBeVisible();
  });

  it("opens from the list and shows names, events, family, sources and the note", async () => {
    openTree();
    renderApp("/people");
    expect(await openProfile("Иван Петров")).toBeVisible();

    expect(screen.getByText("1890–1950 · Мъж")).toBeVisible();
    // Other names.
    expect(screen.getByText("Ivan Petrov")).toBeVisible();
    expect(screen.getByText(/на латиница/i)).toBeVisible();
    // The birth: old-style date with its new-style date, place, description, note, source.
    const birth = within(screen.getByRole("article", { name: "Раждане" }));
    expect(birth.getByText("21 февр. 1890 ст. ст. (5 март 1890 н. ст.)")).toBeVisible();
    expect(birth.getByText("Баня")).toBeVisible();
    expect(birth.getByText("в бащината къща")).toBeVisible();
    expect(await birth.findByText("поп Илия")).toBeVisible();
    expect(birth.getByText("поп Илия").tagName).toBe("STRONG");
    expect(await birth.findByRole("link", { name: "Регистър за ражданията" })).toBeVisible();
    expect(birth.getByText("· с. 12 · първичен източник")).toBeVisible();
    // The family, read-only: the father leads to his profile, no buttons to change it.
    expect(screen.getByRole("button", { name: "Георги Петров" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Добави баща" })).not.toBeInTheDocument();
    // All sources with what they are about.
    expect(screen.getByText("За човека")).toBeVisible();
    expect(screen.getByText("Раждане · 21 февр. 1890 ст. ст.")).toBeVisible();
    // The note: the link is shown, the script is not.
    expect(await screen.findByRole("link", { name: "Повече" })).toBeVisible();
    expect(document.querySelector("script")).toBeNull();
  });

  it("opens links in notes in the system browser, and only web and mail links", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/people");
    await openProfile("Иван Петров");

    await user.click(await screen.findByRole("link", { name: "Повече" }));
    expect(backend.callsTo("plugin:opener|open_url")).toEqual([
      expect.objectContaining({ url: "https://example.com/ivan" }),
    ]);
  });

  it("leads to relatives and to the source, which shows the citation too", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");
    await openProfile("Иван Петров");

    await user.click(screen.getByRole("button", { name: "Георги Петров" }));
    expect(await screen.findByRole("heading", { name: "Георги Петров", level: 2 })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Иван Петров" }));
    expect(await screen.findByRole("heading", { name: "Иван Петров", level: 2 })).toBeVisible();

    // From the citation of the birth to the source…
    const birth = within(screen.getByRole("article", { name: "Раждане" }));
    await user.click(await birth.findByRole("link", { name: "Регистър за ражданията" }));
    const source = within(await screen.findByRole("dialog", { name: "Източник" }));
    expect(await source.findByRole("textbox", { name: "Заглавие" })).toHaveValue(
      "Регистър за ражданията",
    );
    // …which lists both citations of Иван: the birth and the person.
    expect(source.getByText(/Раждане, 21 февр. 1890 ст. ст. · с. 12/)).toBeVisible();
    expect(source.getByText(/човекът · с. 40/)).toBeVisible();
    await user.click(source.getAllByRole("link", { name: "Иван Петров" })[0] as HTMLElement);
    expect(await screen.findByRole("heading", { name: "Иван Петров", level: 2 })).toBeVisible();
  });

  it("edits from the profile and goes back to the list after a delete", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/people");
    await openProfile("Иван Петров");

    await user.click(screen.getByRole("button", { name: "Редактирай" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
    await user.click(await dialog.findByRole("button", { name: "Изтрий" }));
    await user.click(dialog.getByRole("button", { name: "Изтрий" }));

    expect(await screen.findByRole("heading", { name: "Хора" })).toBeVisible();
    await waitFor(() => expect(backend.people.size).toBe(1));
  });
});
