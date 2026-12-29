import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeBackend, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

const WINDOW = { width: 900, height: 600 };
const PANEL = { width: 360, height: 400 };

/** jsdom has no layout: the window, the clan near its middle and the open panel get sizes. */
function layOut() {
  const isPanel = (element: Element) => element.getAttribute("role") === "dialog";
  const isWindow = (element: Element) => element === document.documentElement;
  const sizes = (element: Element) =>
    isWindow(element) ? WINDOW : isPanel(element) ? PANEL : { width: 100, height: 24 };
  for (const [property, side] of [
    ["clientWidth", "width"],
    ["clientHeight", "height"],
    ["offsetWidth", "width"],
    ["offsetHeight", "height"],
  ] as const) {
    vi.spyOn(HTMLElement.prototype, property, "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return sizes(this)[side];
    });
  }
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const { width, height } = sizes(this);
    return isPanel(this) || isWindow(this)
      ? new DOMRect(0, 0, width, height)
      : new DOMRect(300, 290, width, height);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the panel of a clan", () => {
  it("stays inside a 900x600 window when it fits neither below nor above the clan", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    const [petar] = backend.addPeople(personData("Петър", "Желев")) as [number];
    backend.addClans({ name: "Баневи", people: [petar] });
    renderApp(`/people/${petar}`);

    const clan = await screen.findByRole("button", { name: "Баневи" });
    layOut();
    await user.click(clan);
    const panel = await screen.findByRole("dialog");

    await vi.waitFor(() => {
      const top = parseFloat(panel.style.top);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top + PANEL.height).toBeLessThanOrEqual(WINDOW.height);
    });
    expect(parseFloat(panel.style.maxHeight)).toBeLessThanOrEqual(WINDOW.height);
  });
});
