import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { FakeBackend, personData, placeData, sourceData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [ivan, latin] = backend.addPeople(
    personData("Иван", "Петров", { note: "<p>Учител</p>" }),
    personData("Ivan", "Petrov", { sex: "male", note: "<p>Кмет</p>" }),
  ) as [number, number];
  backend.addDuplicates("person", [ivan, latin]);
  return { backend, ivan, latin };
}

const pair = (name: string) => screen.findByRole("region", { name });

describe("the duplicates", () => {
  it("merge two people with the values chosen, as a step of the history", async () => {
    const user = userEvent.setup();
    const { backend, ivan, latin } = openTree();
    renderApp("/duplicates");

    expect(await screen.findByText("1 двойка")).toBeVisible();
    const found = await pair("Двойка: Иван Петров и Ivan Petrov");
    await user.click(within(found).getByRole("button", { name: "Слей…" }));

    const dialog = await screen.findByRole("dialog", { name: "Сливане" });
    // Only what differs; the known sex is offered over the unknown one.
    const name = await within(dialog).findByRole("radiogroup", { name: "Име" });
    expect(within(name).getByRole("radio", { name: "Иван Петров" })).toBeChecked();
    const sex = within(dialog).getByRole("radiogroup", { name: "Пол" });
    expect(within(sex).getByRole("radio", { name: "Мъж" })).toBeChecked();
    expect(within(dialog).queryByRole("radiogroup", { name: "Жив/починал" })).toBeNull();
    const note = within(dialog).getByRole("radiogroup", { name: "Бележка" });
    expect(within(note).getByRole("radio", { name: "И двете" })).toBeChecked();
    await user.click(within(note).getByRole("radio", { name: "Кмет" }));
    await user.click(within(dialog).getByRole("button", { name: "Слей" }));

    expect(await screen.findByText("Няма вероятни дубликати.")).toBeVisible();
    expect(backend.merges).toEqual([
      {
        kind: "person",
        keep: ivan,
        other: latin,
        choice: {
          name: "keep",
          sex: "other",
          living: "keep",
          photo: "keep",
          note: "other",
          birth: "keep",
          death: "keep",
        },
      },
    ]);
    expect(backend.people.has(latin)).toBe(false);
    expect(screen.getByRole("button", { name: /Отмени: сливане на Иван Петров/ })).toBeEnabled();
  });

  it("forget pairs that are not duplicates", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/duplicates");

    const found = await pair("Двойка: Иван Петров и Ivan Petrov");
    await user.click(within(found).getByRole("button", { name: "Не са дубликати" }));
    expect(await screen.findByText("Няма вероятни дубликати.")).toBeVisible();
    expect(backend.notDuplicates.size).toBe(1);
    await user.click(
      screen.getByRole("button", { name: /Отмени: „не са дубликати“ за Иван Петров/ }),
    );
    expect(await screen.findByText("1 двойка")).toBeVisible();
  });

  it("merge places and sources too", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    const [banya, latin] = backend.addPlaces(
      placeData("Баня", "village"),
      placeData("Banya", "other"),
    ) as [number, number];
    backend.addDuplicates("place", [banya, latin]);
    const [register, copy] = backend.addSources(
      sourceData("Регистър"),
      sourceData("Регистър", { author: "Община Баня" }),
    ) as [number, number];
    backend.addDuplicates("source", [register, copy]);
    renderApp("/duplicates");

    await user.click(await screen.findByRole("tab", { name: "Места" }));
    const places = await pair("Двойка: Баня и Banya");
    expect(places).toHaveTextContent("село0 събития");
    await user.click(within(places).getByRole("button", { name: "Слей…" }));
    let dialog = await screen.findByRole("dialog", { name: "Сливане" });
    const kind = await within(dialog).findByRole("radiogroup", { name: "Вид" });
    expect(within(kind).getByRole("radio", { name: "село" })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Слей" }));
    await waitFor(() => expect(backend.places.has(latin)).toBe(false));

    await user.click(screen.getByRole("tab", { name: "Източници" }));
    const sources = await pair("Двойка: Регистър и Регистър");
    await user.click(within(sources).getByRole("button", { name: "Слей…" }));
    dialog = await screen.findByRole("dialog", { name: "Сливане" });
    const author = await within(dialog).findByRole("radiogroup", { name: "Автор" });
    // The author that is there, over none.
    expect(within(author).getByRole("radio", { name: "Община Баня" })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Слей" }));
    await waitFor(() => expect(backend.sources.get(register)?.author).toBe("Община Баня"));
    expect(backend.sources.has(copy)).toBe(false);
  });

  it("are in the menu after the data checks", async () => {
    openTree();
    renderApp("/duplicates");
    await screen.findByText("1 двойка");
    const links = screen.getAllByRole("link").map((link) => link.textContent);
    expect(links.indexOf("Дубликати")).toBe(links.indexOf("Проверка за грешки") + 1);
  });
});

describe("many duplicates", () => {
  it("are shown in parts", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    const ids = backend.addPeople(
      ...Array.from({ length: 12 }, () => personData("Иван", "Петров")),
    ) as number[];
    // 66 pairs.
    for (const [index, first] of ids.entries()) {
      for (const second of ids.slice(index + 1)) backend.addDuplicates("person", [first, second]);
    }
    renderApp("/duplicates");

    expect(await screen.findByText("66 двойки")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Слей…" })).toHaveLength(50);
    await user.click(screen.getByRole("button", { name: "Покажи още (остават 16)" }));
    expect(screen.getAllByRole("button", { name: "Слей…" })).toHaveLength(66);
    expect(screen.queryByRole("button", { name: /Покажи още/ })).toBeNull();
  });
});
