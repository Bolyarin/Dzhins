import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FakeBackend, treeItem } from "../test/fakeBackend";
import { renderApp } from "../test/renderApp";

describe("the side menu", () => {
  // jsdom has no layout, so this checks what makes the section scroll, not the scrolling.
  it("scrolls the items above the settings, which stay at the bottom", async () => {
    new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/people");
    await screen.findByRole("heading", { name: "Хора" });

    const menu = screen.getByTestId("nav-scroll");
    expect(menu).toHaveStyle({ overflowY: "auto", minHeight: "0" });
    expect(within(menu).getByRole("link", { name: "Дървета" })).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Настройки на дървото" })).toBeInTheDocument();
    expect(within(menu).queryByRole("link", { name: "Настройки" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Настройки" })).toBeInTheDocument();
  });
});
