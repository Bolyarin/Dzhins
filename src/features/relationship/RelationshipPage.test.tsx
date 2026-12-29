import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { FakeBackend, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

/** Никола and Мария have Петър and Георги; Петър is Иван's father. */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [nikola, maria, petar, georgi, ivan, samuil] = backend.addPeople(
    personData("Никола", "Петров", { sex: "male" }),
    personData("Мария", "Петрова", { sex: "female" }),
    personData("Петър", "Петров", { sex: "male" }),
    personData("Георги", "Петров", { sex: "male" }),
    personData("Иван", "Петров", { sex: "male" }),
    personData("Самуил", "Илиев", { sex: "male" }),
  ) as [number, number, number, number, number, number];
  backend.addFamilies(familyData(nikola, maria, [petar, georgi]), familyData(petar, null, [ivan]));
  backend.mainPerson = ivan;
  backend.setRelationship(ivan, georgi, [
    ["parent", petar],
    ["sibling", georgi],
  ]);
  backend.setRelationship(georgi, ivan, [
    ["sibling", petar],
    ["child", ivan],
  ]);
  return { backend, ivan, georgi, samuil };
}

describe("the relationship calculator", () => {
  it("names the relationship both ways and shows the path", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/relationship");

    // The main person comes first.
    expect(await screen.findByLabelText("Първи човек")).toHaveValue("Иван Петров");
    expect(screen.getByText("Изберете двама души, за да видите как са свързани.")).toBeVisible();
    await user.type(screen.getByLabelText("Втори човек"), "Георги");
    await user.click(await screen.findByRole("option", { name: /Георги Петров/ }));

    const blood = await screen.findByRole("region", { name: "Кръвно родство" });
    expect(blood).toHaveTextContent("Георги Петров е чичо на Иван Петров.");
    expect(blood).toHaveTextContent("Иван Петров е племенник на Георги Петров.");
    expect(blood).toHaveTextContent("На английски: uncle / nephew");
    const steps = within(within(blood).getByRole("list", { name: "Път" })).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      "Иван Петров",
      "баща:Петър Петров",
      "брат:Георги Петров(общи родители: Никола Петров, Мария Петрова)",
    ]);

    await user.click(screen.getByRole("button", { name: "Размени" }));
    expect(screen.getByLabelText("Първи човек")).toHaveValue("Георги Петров");
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Кръвно родство" })).toHaveTextContent(
        /^Кръвно родствоИван Петров е племенник на Георги Петров\./,
      ),
    );

    const swapped = within(screen.getByRole("region", { name: "Кръвно родство" }));
    await user.click(swapped.getByRole("link", { name: "Петър Петров" }));
    expect(await screen.findByRole("heading", { name: "Петър Петров" })).toBeVisible();
  });

  it("says the parents of siblings in a family with no partners are unknown", async () => {
    const { backend, samuil } = openTree();
    const [sibling] = backend.addPeople(personData("Тестимир", "Примеров", { sex: "male" })) as [
      number,
    ];
    backend.addFamilies(familyData(null, null, [samuil, sibling]));
    backend.setRelationship(samuil, sibling, [["sibling", sibling]]);
    renderApp(`/relationship?a=${samuil}&b=${sibling}`);

    const blood = await screen.findByRole("region", { name: "Кръвно родство" });
    expect(blood).toHaveTextContent("Тестимир Примеров е брат на Самуил Илиев.");
    const steps = within(within(blood).getByRole("list", { name: "Път" })).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      "Самуил Илиев",
      "брат:Тестимир Примеров(Родителите са неизвестни)",
    ]);
  });

  it("opens from a profile and says when there is no connection", async () => {
    const user = userEvent.setup();
    const { samuil } = openTree();
    renderApp(`/people/${samuil}`);

    // The button of the profile, not the menu item.
    await screen.findByRole("heading", { name: "Самуил Илиев" });
    const button = screen
      .getAllByRole("link", { name: "Родство" })
      .find((link) => link.getAttribute("href")?.includes("?a="));
    await user.click(button as HTMLElement);
    expect(await screen.findByLabelText("Първи човек")).toHaveValue("Самуил Илиев");
    await user.type(screen.getByLabelText("Втори човек"), "Иван");
    await user.click(await screen.findByRole("option", { name: /Иван Петров/ }));
    expect(
      await screen.findByText("Не е открита връзка между Самуил Илиев и Иван Петров."),
    ).toBeVisible();
  });

  it("says when the same person is chosen twice", async () => {
    const { ivan } = openTree();
    renderApp(`/relationship?a=${ivan}&b=${ivan}`);
    expect(await screen.findByText("Това е един и същ човек.")).toBeVisible();
  });

  it("is in the menu after the duplicates", async () => {
    openTree();
    renderApp("/relationship");
    await screen.findByLabelText("Първи човек");
    await waitFor(() => {
      const links = screen.getAllByRole("link").map((link) => link.textContent);
      expect(links.indexOf("Родство")).toBe(links.indexOf("Дубликати") + 1);
    });
  });
});
