import "@testing-library/jest-dom/vitest";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import i18n from "../i18n";
import { FakeBackend } from "./fakeBackend";

// findBy… and waitFor give up after 1 s by default. The Windows runner of the release
// workflow is much slower than a desktop (the first render of a page took 2 s there), so
// they wait longer; a test that passes still finishes as soon as its check holds.
configure({ asyncUtilTimeout: 5_000 });

// jsdom lacks a few browser APIs that Mantine relies on.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver = ResizeObserverStub;
// ProseMirror (the note editor) asks where things are on the screen; jsdom has no layout.
document.elementFromPoint = () => null;
Range.prototype.getClientRects = () =>
  ({
    length: 0,
    item: () => null,
    [Symbol.iterator]: [][Symbol.iterator],
  }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
// Mantine's autosizing Textarea listens for web fonts loading.
Object.defineProperty(document, "fonts", {
  configurable: true,
  value: { addEventListener: () => {}, removeEventListener: () => {} },
});
window.HTMLElement.prototype.scrollIntoView = () => {};

// jsdom has no layout, so every element is 0×0 and a virtual list would show no rows.
// Give the virtual lists' scroll boxes (marked `data-virtual-scroll`) a size.
for (const [property, size] of [
  ["clientHeight", 600],
  ["clientWidth", 1000],
] as const) {
  Object.defineProperty(window.HTMLElement.prototype, property, {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute("data-virtual-scroll") ? size : 0;
    },
  });
}

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("bg");
  // An empty backend by default; tests that need trees install their own.
  new FakeBackend().install();
});

afterEach(() => {
  cleanup();
  clearMocks();
});
