import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import i18n from "../../i18n";
import { FakeBackend, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { WORD_IDS } from "./kinshipWords";
import { activateSet, addSet } from "./kinshipWordSets";

/** Георги is the brother of Петър, the father of Иван. */
function openUncle(): string {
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
  return `/relationship?a=${ivan}&b=${georgi}`;
}

function useLocalWords() {
  const words = { father: { word: "тейко" }, fathersSistersHusband: { word: "калеко" } };
  activateSet(addSet("Наши", words));
}

const rowTexts = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole("row")
    .map((row) => [...row.children].map((cell) => cell.textContent).join(": "));

describe("the explanations in the relationship tool", () => {
  it("are listed in the glossary with the words of the set in use", async () => {
    const user = userEvent.setup();
    renderApp(openUncle());
    await user.click(await screen.findByRole("button", { name: "Речник" }));
    const dialog = await screen.findByRole("dialog", { name: "Речник на родствените думи" });
    expect(dialog).toHaveTextContent("Група думи: Книжовни");
    expect(within(dialog).getAllByRole("rowheader").length).toBeGreaterThan(WORD_IDS.length);
    expect(rowTexts(dialog)).toContain("чичо: брат на баща ти");
    expect(rowTexts(dialog)).toContain("свако: мъж на леля ти, сестрата на баща ти");

    act(useLocalWords);
    expect(dialog).toHaveTextContent("Група думи: Наши");
    expect(rowTexts(dialog)).toContain("чичо: брат на тейко ти");
    expect(rowTexts(dialog)).toContain("калеко: мъж на леля ти, сестрата на тейко ти");
    expect(rowTexts(dialog)).not.toContain("свако: мъж на леля ти, сестрата на тейко ти");
  });

  it("are in English in the English interface", async () => {
    const user = userEvent.setup();
    useLocalWords();
    await i18n.changeLanguage("en");
    renderApp(openUncle());
    const blood = await screen.findByRole("region", { name: "Blood relation" });
    await user.hover(within(blood).getByText("uncle"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("your father's brother");

    await user.click(screen.getByRole("button", { name: "Glossary" }));
    const dialog = await screen.findByRole("dialog", { name: "Glossary of kinship words" });
    expect(rowTexts(dialog)).toContain("aunt: your father's or mother's sister");
    expect(dialog).not.toHaveTextContent(/[а-я]/i);
  });

  it("show on hover and on keyboard focus, in the answer and in the path", async () => {
    const user = userEvent.setup();
    useLocalWords();
    renderApp(openUncle());
    const blood = await screen.findByRole("region", { name: "Кръвно родство" });
    await waitFor(() => expect(blood).toHaveTextContent("Георги Петров е чичо на Иван Петров."));

    await user.hover(within(blood).getByText("чичо"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("брат на тейко ти");
    await user.unhover(within(blood).getByText("чичо"));
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());

    // Tab goes from the last field through the two answers to the words of the path.
    const shown: string[] = [];
    act(() => screen.getByLabelText("Втори човек").focus());
    for (let presses = 0; presses < 12 && shown.length < 4; presses++) {
      await user.tab();
      if (!blood.contains(document.activeElement)) continue;
      if (document.activeElement?.tagName === "A") continue;
      const word = document.activeElement?.textContent ?? "";
      await waitFor(() =>
        expect(document.activeElement).toHaveAccessibleDescription(expect.stringMatching(/./)),
      );
      const id = document.activeElement?.getAttribute("aria-describedby") ?? "";
      shown.push(`${word}: ${document.getElementById(id)?.textContent}`);
    }
    expect(shown).toEqual([
      "чичо: брат на тейко ти",
      "племенник: син на брат ти",
      "тейко: мъжът, на когото си син или дъщеря",
      "брат: брат ти, син на тейко ти и майка ти",
    ]);
  });

  it("are next to each entry in the settings and follow the typed words", async () => {
    const user = userEvent.setup();
    addSet("Наши");
    renderApp("/settings");
    await user.click(await screen.findByRole("button", { name: "Думи в „Наши“" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Думи в „Наши“" }));
    const row = dialog.getByLabelText("брат на бащата: дума").closest("tr");
    expect(row).toHaveTextContent("брат на баща ти");
    await user.type(dialog.getByLabelText("баща: дума"), "тейко");
    expect(row).toHaveTextContent("брат на тейко ти");
    await user.clear(dialog.getByLabelText("баща: дума"));
    expect(row).toHaveTextContent("брат на баща ти");
  });
});
