import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import i18n from "../../i18n";
import { FakeBackend, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { STANDARD_WORDS, WORD_IDS } from "./kinshipWords";
import { activateSet, addSet, wordSetsSetting } from "./kinshipWordSets";

const KALEKO = "мъж на сестрата на бащата";

const setRows = () =>
  within(screen.getByRole("list", { name: "Групи" }))
    .getAllByRole("listitem")
    .map((row) => row.firstElementChild?.textContent);

describe("the local kinship words in the settings", () => {
  it("make a set, fill it in and use it; every change is saved while typing", async () => {
    const user = userEvent.setup();
    const { unmount } = renderApp("/settings");

    const active = await screen.findByLabelText("Коя група се ползва", { selector: "input" });
    expect(active).toHaveValue("Книжовни");
    await user.click(screen.getByRole("button", { name: "Нова група" }));
    const naming = within(await screen.findByRole("dialog", { name: "Нова група" }));
    await user.click(naming.getByRole("button", { name: "Създай" }));
    expect(naming.getByText("Напишете име.")).toBeVisible();
    await user.type(naming.getByLabelText("Име на групата"), "книжовни{Enter}");
    expect(naming.getByText("Вече има група с това име.")).toBeVisible();
    await user.clear(naming.getByLabelText("Име на групата"));
    await user.type(naming.getByLabelText("Име на групата"), "Тракийски{Enter}");

    // The new set opens with every relative, the standard words as placeholders.
    const dialog = within(await screen.findByRole("dialog", { name: "Думи в „Тракийски“" }));
    const inputs = dialog.getAllByLabelText(/: дума$/);
    expect(inputs).toHaveLength(WORD_IDS.length);
    const word = dialog.getByLabelText(`${KALEKO}: дума`);
    const definite = dialog.getByLabelText(`${KALEKO}: членувана форма`);
    expect(word).toHaveAttribute("placeholder", STANDARD_WORDS.fathersSistersHusband.word);
    expect(definite).toBeDisabled();
    await user.type(word, "калеко");
    expect(definite).toHaveValue("калекото");
    await user.clear(definite);
    expect(definite).toHaveValue("");
    await user.type(definite, "калекът");

    // Gone without leaving the field or closing the dialog: nothing is lost.
    unmount();
    expect(wordSetsSetting.get().sets).toEqual([
      {
        id: 1,
        name: "Тракийски",
        words: { fathersSistersHusband: { word: "калеко", definite: "калекът" } },
      },
    ]);

    renderApp("/settings");
    await user.click(await screen.findByLabelText("Коя група се ползва", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "Тракийски" }));
    expect(wordSetsSetting.get().active).toBe(1);

    // A new word has a new definite form; no word means the standard one.
    await user.click(screen.getByRole("button", { name: "Думи в „Тракийски“" }));
    const again = within(await screen.findByRole("dialog", { name: "Думи в „Тракийски“" }));
    await user.type(again.getByLabelText(`${KALEKO}: дума`), "вци");
    expect(again.getByLabelText(`${KALEKO}: членувана форма`)).toHaveValue("калековцито");
    await user.clear(again.getByLabelText(`${KALEKO}: дума`));
    expect(wordSetsSetting.get().sets[0]?.words).toEqual({});
  });

  it("rename, copy and delete the sets, but not the standard one", async () => {
    const user = userEvent.setup();
    activateSet(null);
    const id = addSet("Наши", { grandfather: { word: "дедо" } });
    activateSet(id);
    renderApp("/settings");

    await user.click(await screen.findByRole("button", { name: "Копирай „Наши“" }));
    await user.click(screen.getByRole("button", { name: "Копирай „Наши“" }));
    expect(setRows()).toEqual(["Книжовни", "Наши", "Наши (копие)", "Наши (копие 2)"]);
    expect(wordSetsSetting.get().sets[1]?.words).toEqual({ grandfather: { word: "дедо" } });
    expect(screen.queryByRole("button", { name: /„Книжовни“/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Преименувай „Наши (копие)“" }));
    const naming = within(
      await screen.findByRole("dialog", { name: "Преименувай „Наши (копие)“" }),
    );
    await user.clear(naming.getByLabelText("Име на групата"));
    await user.type(naming.getByLabelText("Име на групата"), "Родопски");
    await user.click(naming.getByRole("button", { name: "Запази" }));
    expect(setRows()).toEqual(["Книжовни", "Наши", "Родопски", "Наши (копие 2)"]);

    // Deleting the set in use brings the standard words back.
    await user.click(screen.getByRole("button", { name: "Изтрий „Наши“" }));
    const deleting = within(await screen.findByRole("dialog", { name: "Изтриване на група" }));
    await user.click(deleting.getByRole("button", { name: "Изтрий" }));
    expect(setRows()).toEqual(["Книжовни", "Родопски", "Наши (копие 2)"]);
    expect(screen.getByLabelText("Коя група се ползва", { selector: "input" })).toHaveValue(
      "Книжовни",
    );
    expect(wordSetsSetting.get().active).toBeNull();
  });

  it("shorten a long name when copying, so that the copy fits the limit", async () => {
    const user = userEvent.setup();
    // 60 characters; the cut for the first copy falls in the middle of the last character of
    // the first part (two UTF-16 units) and the cut for the second right after a space.
    const name = `${"а".repeat(49)} б🌳${"в".repeat(7)}`;
    addSet(name);
    renderApp("/settings");

    const button = await screen.findByRole("button", { name: `Копирай „${name}“` });
    await user.click(button);
    await user.click(button);
    await user.click(button);
    const names = wordSetsSetting.get().sets.map((set) => set.name);
    expect(names).toEqual([
      name,
      `${"а".repeat(49)} б (копие)`,
      `${"а".repeat(49)} (копие 2)`,
      `${"а".repeat(49)} (копие 3)`,
    ]);
    for (const copied of names) expect(copied.length).toBeLessThanOrEqual(60);
  });

  it("are used by the relationship tool in Bulgarian only", async () => {
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    const [petar, georgi, ivan] = backend.addPeople(
      personData("Петър", "Петров", { sex: "male" }),
      personData("Георги", "Петров", { sex: "male" }),
      personData("Иван", "Петров", { sex: "male" }),
    ) as [number, number, number];
    backend.addFamilies(familyData(petar, null, [ivan]));
    backend.setRelationship(ivan, georgi, [
      ["parent", petar],
      ["sibling", georgi],
    ]);
    activateSet(addSet("Наши", { father: { word: "тейко" }, brothersSon: { word: "братанец" } }));
    renderApp(`/relationship?a=${ivan}&b=${georgi}`);

    const blood = await screen.findByRole("region", { name: "Кръвно родство" });
    await waitFor(() => expect(blood).toHaveTextContent("Георги Петров е чичо на Иван Петров."));
    expect(blood).toHaveTextContent("Иван Петров е братанец на Георги Петров.");
    expect(blood).toHaveTextContent("Книжовно: чичо / племенник · На английски: uncle / nephew");
    expect(blood).toHaveTextContent("тейко:Петър Петров");

    await i18n.changeLanguage("en");
    const english = await screen.findByRole("region", { name: "Blood relation" });
    expect(english).toHaveTextContent("In Bulgarian: чичо / племенник");
    expect(english).not.toHaveTextContent(/братанец|тейко|Standard/);
  });
});
