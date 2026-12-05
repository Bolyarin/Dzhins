import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { FakeBackend, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

describe("tree views", () => {
  it("picks up a tree that is already open and shows its name in the sidebar", async () => {
    new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/");

    expect(await screen.findByText("Желеви", { selector: "nav *" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Хора" })).not.toHaveAttribute("data-disabled");
    await waitFor(() => expect(document.title).toBe("Желеви — Джинс"));
  });

  it("shows when a view arrives while it is not built yet", async () => {
    new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/family");

    expect(await screen.findByRole("heading", { name: "Семеен изглед" })).toBeVisible();
    expect(screen.getByText("Този изглед идва в стъпка 1.7 от плана.")).toBeVisible();
  });

  it("sends tree views back to the start screen when no tree is open", async () => {
    renderApp("/people");
    expect(await screen.findByRole("heading", { name: "Твоите родословни дървета" })).toBeVisible();
  });

  it("closes the tree from the sidebar", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/family");

    await user.click(await screen.findByRole("button", { name: "Затвори дървото" }));

    expect(await screen.findByRole("heading", { name: "Твоите родословни дървета" })).toBeVisible();
    expect(backend.callsTo("close_tree")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Хора" })).toHaveAttribute("data-disabled", "true");
    expect(document.title).toBe("Джинс");
  });
});
