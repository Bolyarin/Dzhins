import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FOLDER,
  FakeBackend,
  eventData,
  familyData,
  personData,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { pngBase64 } from "./png";

// The test window has no canvas to draw a PNG on.
vi.mock("./png", () => ({ pngBase64: vi.fn(async () => btoa("PNG-from-canvas")) }));

const DESKTOP = "C:\\Users\\me\\Desktop";

/** Георги + Мария ← Иван (Arrows point from parents to children.) */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const born = (year: number) => [eventData("birth", { kind: "plain", start: { year } })];
  const [georgi, maria, ivan] = backend.addPeople(
    personData("Георги", "Петров", { sex: "male", events: born(1860) }),
    personData("Мария", "Петрова", { sex: "female", events: born(1865) }),
    personData("Иван", "Петров", { sex: "male", events: born(1890) }),
  ) as [number, number, number];
  backend.addFamilies(familyData(georgi, maria, [ivan]));
  return { backend, ids: { georgi, maria, ivan } };
}

/** What was saved, decoded. */
const saved = (backend: FakeBackend) =>
  backend.callsTo("save_export").map(({ path, data }) => ({ path, text: atob(data as string) }));

describe("printing and exporting a chart", () => {
  it("saves the whole chart as PDF, SVG and PNG", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/ancestors/${ids.ivan}`);

    await screen.findByRole("region", { name: "Предци" });
    await user.click(screen.getByRole("button", { name: "Печат и експорт" }));
    const dialog = within(
      await screen.findByRole("dialog", { name: "Печат и експорт на диаграмата" }),
    );
    expect(dialog.getByRole("radio", { name: "На една страница" })).toBeChecked();
    expect(dialog.getByRole("status")).toHaveTextContent(
      /^1 страница A4, пейзаж; диаграмата е \d+ %/,
    );

    // Several pages: how many is said before saving.
    await user.click(dialog.getByRole("radio", { name: "На няколко страници" }));
    expect(dialog.getByRole("status")).toHaveTextContent("1 страница (1 × 1, без празните).");
    await user.click(dialog.getByLabelText("Мащаб", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "200 %" }));
    expect(dialog.getByRole("status")).toHaveTextContent(/страници \(\d+ × \d+, без празните\)/);

    backend.dialogResult = `${DESKTOP}\\предци.pdf`;
    await user.click(dialog.getByRole("button", { name: "Запази…" }));
    expect(
      await dialog.findByText(`Записано в ${DESKTOP}\\предци.pdf.`, {}, { timeout: 15_000 }),
    ).toBeInTheDocument();
    const save = backend.callsTo("plugin:dialog|save")[0] as {
      options: { defaultPath: string; filters: { extensions: string[] }[] };
    };
    expect(save.options.defaultPath).toBe(`${DEFAULT_FOLDER}\\Желеви - предци на Иван Петров.pdf`);
    expect(save.options.filters[0]?.extensions).toEqual(["pdf"]);
    expect(saved(backend)[0]?.text.slice(0, 5)).toBe("%PDF-");

    await user.click(dialog.getByRole("button", { name: "Отвори" }));
    await waitFor(() =>
      expect(backend.callsTo("open_export")).toEqual([{ path: `${DESKTOP}\\предци.pdf` }]),
    );

    await user.click(dialog.getByRole("radio", { name: "SVG" }));
    backend.dialogResult = `${DESKTOP}\\предци.svg`;
    await user.click(dialog.getByRole("button", { name: "Запази…" }));
    await waitFor(() => expect(saved(backend)).toHaveLength(2));
    const svg = new TextDecoder().decode(
      Uint8Array.from(saved(backend)[1]?.text ?? "", (char) => char.charCodeAt(0)),
    );
    expect(svg).toMatch(/^<svg /);
    expect(svg).toContain(">Предци на Иван Петров</text>");
    expect(svg).toContain(">Мария Петрова</text>");

    await user.click(dialog.getByRole("radio", { name: "PNG" }));
    expect(dialog.getByRole("status")).toHaveTextContent(/^\d+ × \d+ точки\.$/);
    backend.dialogResult = `${DESKTOP}\\предци.png`;
    await user.click(dialog.getByRole("button", { name: "Запази…" }));
    await waitFor(() => expect(saved(backend)).toHaveLength(3));
    expect(saved(backend)[2]).toEqual({ path: `${DESKTOP}\\предци.png`, text: "PNG-from-canvas" });
    const pngSave = backend.callsTo("plugin:dialog|save")[2] as {
      options: { defaultPath: string };
    };
    expect(pngSave.options.defaultPath).toBe(
      `${DEFAULT_FOLDER}\\Желеви - предци на Иван Петров.png`,
    );
  }, 60_000);

  it("does not show who is selected", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/ancestors/${ids.ivan}`);
    const region = await screen.findByRole("region", { name: "Предци" });
    const save = async () => {
      await user.click(screen.getByRole("button", { name: "Печат и експорт" }));
      const dialog = within(await screen.findByRole("dialog"));
      await user.click(dialog.getByRole("radio", { name: "SVG" }));
      backend.dialogResult = `${DESKTOP}\\предци.svg`;
      const before = saved(backend).length;
      await user.click(dialog.getByRole("button", { name: "Запази…" }));
      await waitFor(() => expect(saved(backend)).toHaveLength(before + 1));
      await user.click(dialog.getByRole("button", { name: "Затвори" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      return saved(backend)[before]?.text;
    };

    const centreSelected = await save();
    expect(centreSelected).toContain('stroke="#12b886" stroke-width="3"');
    const maria = within(region).getByRole("button", { name: /Мария Петрова/ });
    await user.click(maria);
    expect(maria).toHaveAttribute("data-selected");
    expect(await save()).toBe(centreSelected);
  }, 30_000);

  it("uses the chosen direction", async () => {
    // Ivan at the top and his parents beside each other below him.
    localStorage.setItem("dzhins.chart.ancestors.direction", '"bottom"');
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/ancestors/${ids.ivan}`);
    await screen.findByRole("region", { name: "Предци" });
    await user.click(screen.getByRole("button", { name: "Печат и експорт" }));
    const dialog = within(await screen.findByRole("dialog"));
    // 464 × 208 and the margins, the title and the footer.
    const [width, height] = [528, 372];

    await user.click(dialog.getByRole("radio", { name: "SVG" }));
    backend.dialogResult = `${DESKTOP}\\предци.svg`;
    await user.click(dialog.getByRole("button", { name: "Запази…" }));
    await waitFor(() => expect(saved(backend)).toHaveLength(1));
    const svg = new TextDecoder().decode(
      Uint8Array.from(saved(backend)[0]?.text ?? "", (char) => char.charCodeAt(0)),
    );
    expect(svg).toContain(`width="${width}" height="${height}"`);
    const places = [...svg.matchAll(/<g transform="translate\(([-\d.]+),([-\d.]+)\)"><rect/g)];
    expect(places.map(([, x, y]) => [Number(x), Number(y)])).toEqual([
      [-110, 0],
      [-232, 136],
      [12, 136],
    ]);

    await user.click(dialog.getByRole("radio", { name: "PNG" }));
    backend.dialogResult = `${DESKTOP}\\предци.png`;
    await user.click(dialog.getByRole("button", { name: "Запази…" }));
    await waitFor(() => expect(saved(backend)).toHaveLength(2));
    const [picture, pngWidth, pngHeight] = vi.mocked(pngBase64).mock.lastCall ?? [];
    expect(picture).toContain('<g transform="translate(-232,136)">');
    expect((pngWidth ?? 0) / (pngHeight ?? 1)).toBeCloseTo(width / height);

    await user.click(dialog.getByRole("radio", { name: "PDF" }));
    await user.click(dialog.getByRole("radio", { name: /Плакат/ }));
    backend.dialogResult = `${DESKTOP}\\предци.pdf`;
    await user.click(dialog.getByRole("button", { name: "Запази…" }));
    await waitFor(() => expect(saved(backend)).toHaveLength(3), { timeout: 15_000 });
    const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(saved(backend)[2]?.text ?? "");
    expect(Number(box?.[1])).toBeGreaterThan(Number(box?.[2]));
  }, 60_000);

  it("names the fan after its own chart and can leave out the title", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree();
    renderApp(`/fan/${ids.ivan}`);

    await screen.findByRole("region", { name: "Ветрило" });
    await user.click(screen.getByRole("button", { name: "Печат и експорт" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("radio", { name: "SVG" }));
    await user.click(dialog.getByRole("checkbox", { name: /Със заглавие/ }));
    backend.dialogResult = null;
    await user.click(dialog.getByRole("button", { name: "Запази…" }));
    await waitFor(() => expect(backend.callsTo("plugin:dialog|save")).toHaveLength(1));
    const save = backend.callsTo("plugin:dialog|save")[0] as { options: { defaultPath: string } };
    expect(save.options.defaultPath).toBe(`${DEFAULT_FOLDER}\\Желеви - ветрило на Иван Петров.svg`);
    // Cancelled: nothing is written.
    expect(backend.callsTo("save_export")).toEqual([]);

    backend.dialogResult = `${DESKTOP}\\ветрило.svg`;
    await user.click(dialog.getByRole("button", { name: "Запази…" }));
    await waitFor(() => expect(saved(backend)).toHaveLength(1));
    const svg = new TextDecoder().decode(
      Uint8Array.from(saved(backend)[0]?.text ?? "", (char) => char.charCodeAt(0)),
    );
    expect(svg).not.toContain("Предци на Иван Петров");
    expect(svg).toContain(">Иван Петров</text>");
  }, 30_000);
});
