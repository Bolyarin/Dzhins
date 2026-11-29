import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { FakeBackend, eventData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  backend.addPeople(
    personData("Иван", "Петров", {
      events: [eventData("birth", { kind: "plain", start: { year: 1890 } })],
    }),
    personData("Мария", "Петрова"),
  );
  return backend;
}

describe("quick search", () => {
  it("opens with Ctrl+K, finds people in Latin and opens the profile", async () => {
    const user = userEvent.setup();
    const backend = openTree();
    renderApp("/");
    await screen.findByText("Желеви", { selector: "nav *" });
    expect(backend.callsTo("list_people")).toHaveLength(0);

    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("textbox", { name: "Търси човек по име…" });
    await user.type(search, "ivan");
    // The spotlight may still be fading in, so "visible" would be flaky.
    expect(await screen.findByText("р. 1890")).toBeInTheDocument();
    expect(screen.queryByText("Мария Петрова")).not.toBeInTheDocument();
    await user.click(screen.getByText("Иван Петров"));

    expect(await screen.findByRole("heading", { name: "Иван Петров", level: 2 })).toBeVisible();
  });

  it("opens from the field in the top bar", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/places");

    await user.click(await screen.findByRole("textbox", { name: "Търсене…" }));
    const dialog = within(await screen.findByRole("dialog"));
    // The spotlight may still be fading in, so "visible" would be flaky.
    expect(await dialog.findByRole("textbox", { name: "Търси човек по име…" })).toBeInTheDocument();
    expect(await dialog.findByText("Мария Петрова")).toBeInTheDocument();
  });
});
