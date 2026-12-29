import { describe, expect, it } from "vitest";
import type { AncestorNode, DescendantNode, PersonBrief } from "../../api/families";
import { mediaUrls } from "../../api/media";
import { emptyName } from "../../api/people";
import i18n from "../../i18n";
import { DEFAULT_BOX_SETTINGS } from "../family/boxSettings";
import {
  chartPdf,
  MAX_PAGES,
  OVERLAP,
  PAGE_MARGIN,
  PAPERS,
  pagesWithContent,
  planPages,
  plannedPages,
  pngSize,
  PT_PER_PX,
} from "./chartPages";
import {
  escapeXml,
  exportDrawing,
  svgOf,
  type DrawingOptions,
  type ExportChart,
} from "./exportDrawing";
import { layoutFan } from "./fan";
import { BOX_WIDTH, layoutChart } from "./layout";
import { layoutWhole } from "./whole";

const PHOTO = { mediaId: 7, key: "abc", crop: { x: 0, y: 0, width: 1, height: 1 } };

function person(
  id: number,
  given: string,
  sex: PersonBrief["sex"],
  extra: Partial<PersonBrief> = {},
): PersonBrief {
  return {
    id,
    sex,
    name: { ...emptyName(), given, surname: sex === "female" ? "Петрова" : "Петров" },
    birth: null,
    death: null,
    birthPlace: "",
    birthTime: null,
    birthRegistered: null,
    deceased: false,
    photo: null,
    ...extra,
  };
}

const ancestor = (
  who: PersonBrief,
  parents: AncestorNode[] = [],
  hasMore = false,
): AncestorNode => ({
  person: who,
  parents,
  hasMore,
});

const ivan = person(1, "Иван", "male", {
  birth: { kind: "plain", start: { year: 1890 } },
  death: { kind: "plain", start: { year: 1960 } },
  deceased: true,
  photo: PHOTO,
});
const georgi = person(2, "Георги", "male");
const maria = person(3, "Ма & <Ми>", "female");

const ancestors: ExportChart = {
  kind: "boxes",
  layout: layoutChart("ancestors", ancestor(ivan, [ancestor(georgi, [], true), ancestor(maria)])),
};

function options(extra: Partial<DrawingOptions> = {}): DrawingOptions {
  return {
    t: i18n.t,
    settings: DEFAULT_BOX_SETTINGS,
    nameFormat: "givenSurname",
    clansOf: () => [],
    centre: 1,
    photos: new Map(),
    marriageSign: "⚭",
    title: null,
    ...extra,
  };
}

describe("chart export drawing", () => {
  it("draws the line of siblings with unknown parents", () => {
    const layout = layoutWhole({
      people: [georgi, maria],
      families: [{ id: 1, partners: [], children: [2, 3] }],
    });
    const svg = svgOf(exportDrawing({ kind: "boxes", layout }, options()));
    expect(layout.links).toHaveLength(3);
    for (const link of layout.links) expect(svg).toContain(`d="${link.path}"`);
  });

  it("draws every box of the chart, with the title and the footer when asked", () => {
    const bare = exportDrawing(ancestors, options());
    const bounds = ancestors.kind === "boxes" ? ancestors.layout.bounds : null;
    expect(bare.width).toBe(Math.ceil((bounds?.width ?? 0) + 64));
    expect(bare.height).toBe(Math.ceil((bounds?.height ?? 0) + 64));

    const titled = exportDrawing(
      ancestors,
      options({ title: { title: "Предци на Иван Петров", footer: "Желеви · 6 дек. 2026 г." } }),
    );
    expect(titled.height).toBe(bare.height + 56 + 44);
    const svg = svgOf(titled);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="\d+" height="\d+"/);
    expect(svg).toContain(">Предци на Иван Петров</text>");
    expect(svg).toContain(">Желеви · 6 дек. 2026 г.</text>");
    expect(svg).toContain(">Иван Петров</text>");
    expect(svg).toContain(">1890–1960</text>");
    expect(svg).toContain(">Георги Петров</text>");
    // Names are escaped.
    expect(svg).toContain(">Ма &amp; &lt;Ми&gt; Петрова</text>");
    expect(svg).toContain('fill="#4a8fe7" opacity="0.45"'); // dead: paler
    expect(svg).toContain('fill="#e5689f"/>'); // living woman
    expect(svg).toContain("†");
    // Georgi has more ancestors.
    expect(svg.match(/>\+<\/text>/g)).toHaveLength(1);
  });

  it("puts in the photos it has and a silhouette for the others", () => {
    const url = mediaUrls.avatar(PHOTO.key, PHOTO.crop);
    const withPhoto = svgOf(
      exportDrawing(
        ancestors,
        options({ photos: new Map([[url, "data:image/jpeg;base64,AAAA"]]) }),
      ),
    );
    expect(withPhoto).toContain(
      '<g clip-path="url(#photo0)"><image href="data:image/jpeg;base64,AAAA"',
    );
    const without = svgOf(exportDrawing(ancestors, options()));
    expect(without).not.toContain("<image");
    expect(without).toContain('fill="#f1f3f5"');
    const noPhotos = svgOf(
      exportDrawing(
        ancestors,
        options({
          settings: { ...DEFAULT_BOX_SETTINGS, photo: false },
          photos: new Map([[url, "x"]]),
        }),
      ),
    );
    expect(noPhotos).not.toContain("<image");
    expect(noPhotos).not.toContain('fill="#f1f3f5"');
  });

  it("writes the partners after the sign it is given", () => {
    const root: DescendantNode = {
      person: ivan,
      partners: [person(4, "Елена", "female")],
      children: [],
      hasMore: false,
    };
    const chart: ExportChart = { kind: "boxes", layout: layoutChart("descendants", root) };
    expect(svgOf(exportDrawing(chart, options()))).toContain(">⚭ Елена</text>");
    expect(svgOf(exportDrawing(chart, options({ marriageSign: "∞" })))).toContain(
      ">∞ Елена</text>",
    );
  });

  it("leaves out what a part of the drawing does not show", () => {
    const drawing = exportDrawing(ancestors, options());
    const left = svgOf(drawing, { x0: 0, y0: 0, x1: 100, y1: drawing.height });
    expect(left).toContain('viewBox="0 0 100 ');
    expect(left).toContain(">Иван Петров</text>");
    expect(left).not.toContain("Георги");
  });

  it("draws the fan with empty places", () => {
    const fan: ExportChart = { kind: "fan", fan: layoutFan(ancestor(ivan, [ancestor(georgi)]), 3) };
    const svg = svgOf(exportDrawing(fan, options()));
    expect(svg).toContain(">Иван Петров</text>");
    expect(svg).toContain(">Георги Петров</text>");
    expect(svg).toContain('stroke-dasharray="4 3"');
  });

  it("frames the person in the centre, in the boxes and in the fan", () => {
    const accents = (svg: string) => svg.match(/#12b886/g) ?? [];
    const framed = svgOf(exportDrawing(ancestors, options({ centre: 2 })));
    expect(framed.match(/stroke="#12b886" stroke-width="3"/g)).toHaveLength(1);
    const line = framed.split("\n").find((each) => each.includes("#12b886"));
    expect(line).toContain(">Георги Петров</text>");
    // Nobody in the centre: no frame, and no other marks in that colour.
    expect(accents(svgOf(exportDrawing(ancestors, options({ centre: 99 }))))).toHaveLength(0);

    const fan: ExportChart = { kind: "fan", fan: layoutFan(ancestor(ivan, [ancestor(georgi)]), 3) };
    expect(accents(svgOf(exportDrawing(fan, options())))).toHaveLength(1);
  });

  it("escapes text for XML", () => {
    expect(escapeXml(`a & b < c > "d"`)).toBe("a &amp; b &lt; c &gt; &quot;d&quot;");
  });
});

/** A drawing of a given size, with one box in the top left corner. */
function drawingOf(width: number, height: number) {
  const drawing = exportDrawing(ancestors, options());
  return { ...drawing, width, height };
}

describe("chart export pages", () => {
  it("fits the chart on one page, turned to its shape", () => {
    const wide = planPages(drawingOf(2000, 1000), { mode: "fit", paper: "A4" });
    const [a4Width, a4Height] = PAPERS.A4;
    expect(wide.pages).toHaveLength(1);
    const page = wide.pages[0];
    expect([page?.width, page?.height]).toEqual([a4Height, a4Width]);
    expect(page?.drawWidth).toBeCloseTo(a4Height - 2 * PAGE_MARGIN);
    expect(wide.scale).toBeCloseTo((a4Height - 2 * PAGE_MARGIN) / 2000 / PT_PER_PX);

    const tall = planPages(drawingOf(500, 3000), { mode: "fit", paper: "A0" });
    expect(tall.pages[0]?.width).toBe(PAPERS.A0[0]);
  });

  it("prints a poster in the normal size, but at most 5 m", () => {
    const poster = planPages(drawingOf(1000, 400), { mode: "poster" });
    expect(poster.scale).toBe(1);
    expect(poster.pages[0]?.drawWidth).toBe(750);
    expect(poster.pages[0]?.width).toBe(751);

    const huge = planPages(drawingOf(40000, 1000), { mode: "poster" });
    expect(huge.pages[0]?.drawWidth).toBeCloseTo(14400);
    expect(huge.scale).toBeCloseTo(14400 / 40000 / PT_PER_PX);
  });

  it("splits the chart into overlapping pages and leaves out the empty ones", () => {
    const [width, height] = [PAPERS.A4[1], PAPERS.A4[0]];
    const room = [width - 2 * PAGE_MARGIN, height - 2 * PAGE_MARGIN] as const;
    // At 100 %: two pages wide and one high.
    const drawing = drawingOf((room[0] * 2 - OVERLAP) / PT_PER_PX - 10, room[1] / PT_PER_PX - 10);
    const plan = planPages(drawing, { mode: "tiles", paper: "A4", landscape: true, percent: 100 });
    expect([plan.columns, plan.rows]).toEqual([2, 1]);
    expect(plan.pages.map((page) => [page.row, page.column])).toEqual([
      [1, 1],
      [1, 2],
    ]);
    const second = plan.pages[1];
    expect(second?.view.x0).toBeCloseTo((room[0] - OVERLAP) / PT_PER_PX);
    expect(second?.drawWidth).toBeCloseTo(room[0]);
    // The only box is on the first page.
    expect(pagesWithContent(drawing, plan)).toHaveLength(1);

    const half = planPages(drawing, { mode: "tiles", paper: "A4", landscape: true, percent: 50 });
    expect([half.columns, half.rows]).toEqual([1, 1]);
  });

  it("does not make more than the most pages", () => {
    const plan = planPages(drawingOf(100000, 100000), {
      mode: "tiles",
      paper: "A4",
      landscape: false,
      percent: 100,
    });
    expect(plannedPages(plan)).toBeGreaterThan(MAX_PAGES);
    expect(plan.pages).toEqual([]);
  });

  it("makes a PDF document with a label on each tiled page", () => {
    const drawing = exportDrawing(ancestors, options());
    const doc = chartPdf(
      drawing,
      { mode: "tiles", paper: "A4", landscape: true, percent: 200 },
      "Предци",
      (page, index, count) => `ред ${page.row}, колона ${page.column} · ${index + 1}/${count}`,
    );
    const content = doc.content as { stack: { svg?: string; text?: string }[] }[];
    expect(content.length).toBeGreaterThan(1);
    expect(content[0]?.stack[0]?.svg).toContain("<svg");
    expect(content[0]?.stack[1]?.text).toBe(`ред 1, колона 1 · 1/${content.length}`);
    expect(doc.pageMargins).toEqual([0, 0, 0, 0]);

    const single = chartPdf(drawing, { mode: "fit", paper: "A3" }, "Предци", () => "");
    const only = single.content as { stack: unknown[] }[];
    expect(only).toHaveLength(1);
    expect(only[0]?.stack).toHaveLength(1);
  });

  it("makes a PNG smaller when it would be too big", () => {
    expect(pngSize(drawingOf(1000, 500), 2)).toEqual({ width: 2000, height: 1000, scale: 2 });
    const wide = pngSize(drawingOf(20000, 1000), 2);
    expect(wide.width).toBe(16384);
    expect(wide.scale).toBeCloseTo(16384 / 20000);
    const big = pngSize(drawingOf(12000, 12000), 1);
    expect(big.width * big.height).toBeLessThanOrEqual(100_000_000);
  });

  it("box width stays as in the chart", () => {
    expect(BOX_WIDTH).toBe(220);
  });
});
