import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { Area } from "./layout";
import { hasContent, INK, svgOf, wholeArea, type Drawing } from "./exportDrawing";

/** Paper sizes in points, portrait. */
export const PAPERS = {
  A4: [595.28, 841.89],
  A3: [841.89, 1190.55],
  A2: [1190.55, 1683.78],
  A1: [1683.78, 2383.94],
  A0: [2383.94, 3370.39],
} as const;
export type Paper = keyof typeof PAPERS;
export const FIT_PAPERS: readonly Paper[] = ["A4", "A3", "A2", "A1", "A0"];
export const TILE_PAPERS: readonly Paper[] = ["A4", "A3"];
export const TILE_SCALES = [25, 50, 75, 100, 125, 150, 200] as const;

/** Points per pixel of the chart in its normal size (96 px are 72 pt). */
export const PT_PER_PX = 0.75;
/** The biggest page a PDF can have: 200 inches, about 5 m. */
export const MAX_PDF_SIDE = 14400;
export const MAX_PAGES = 300;
/** About 1 cm: the margin of a page, and how much tiled pages overlap. */
export const PAGE_MARGIN = 28;
export const OVERLAP = 28;
/** The biggest PNG side, and the most pixels (about 400 MB in memory). */
export const MAX_PNG_SIDE = 16384;
export const MAX_PNG_PIXELS = 100_000_000;

/** How a PDF of a chart is laid out (spec 7.5). */
export type PdfLayout =
  | { mode: "fit"; paper: Paper }
  | { mode: "poster" }
  | { mode: "tiles"; paper: Paper; landscape: boolean; percent: number };

/** One page: its size, the part of the drawing on it, and where that goes (points). */
export interface PdfPage {
  width: number;
  height: number;
  view: Area;
  x: number;
  y: number;
  drawWidth: number;
  drawHeight: number;
  /** From 1, for tiled pages. */
  row: number;
  column: number;
}

export interface PdfPlan {
  pages: PdfPage[];
  rows: number;
  columns: number;
  /** How big the chart is printed, against its normal size (1 = 100 %). */
  scale: number;
}

function paperSize(paper: Paper, landscape: boolean): [number, number] {
  const [width, height] = PAPERS[paper];
  return landscape ? [height, width] : [width, height];
}

/** How many tiles of `size` with `step` between them cover `length`. */
function tileCount(length: number, size: number, step: number): number {
  return length <= size ? 1 : Math.ceil((length - size) / step) + 1;
}

/** The pages of a PDF of the drawing, empty ones included. */
export function planPages(drawing: Drawing, layout: PdfLayout): PdfPlan {
  const whole = wholeArea(drawing);
  if (layout.mode === "fit") {
    const [width, height] = paperSize(layout.paper, drawing.width > drawing.height);
    const [roomWidth, roomHeight] = [width - 2 * PAGE_MARGIN, height - 2 * PAGE_MARGIN];
    const k = Math.min(roomWidth / drawing.width, roomHeight / drawing.height);
    const [drawWidth, drawHeight] = [drawing.width * k, drawing.height * k];
    const page = {
      width,
      height,
      view: whole,
      x: (width - drawWidth) / 2,
      y: (height - drawHeight) / 2,
      drawWidth,
      drawHeight,
      row: 1,
      column: 1,
    };
    return { pages: [page], rows: 1, columns: 1, scale: k / PT_PER_PX };
  }
  if (layout.mode === "poster") {
    const k = Math.min(PT_PER_PX, MAX_PDF_SIDE / Math.max(drawing.width, drawing.height));
    const [drawWidth, drawHeight] = [drawing.width * k, drawing.height * k];
    // A little room, so that rounding does not push the drawing to a second page.
    const page = {
      width: Math.ceil(drawWidth) + 1,
      height: Math.ceil(drawHeight) + 1,
      view: whole,
      x: 0,
      y: 0,
      drawWidth,
      drawHeight,
      row: 1,
      column: 1,
    };
    return { pages: [page], rows: 1, columns: 1, scale: k / PT_PER_PX };
  }
  const [width, height] = paperSize(layout.paper, layout.landscape);
  const k = PT_PER_PX * (layout.percent / 100);
  const [roomWidth, roomHeight] = [width - 2 * PAGE_MARGIN, height - 2 * PAGE_MARGIN];
  const [tileWidth, tileHeight] = [roomWidth / k, roomHeight / k];
  const [stepX, stepY] = [(roomWidth - OVERLAP) / k, (roomHeight - OVERLAP) / k];
  const columns = tileCount(drawing.width, tileWidth, stepX);
  const rows = tileCount(drawing.height, tileHeight, stepY);
  const pages: PdfPage[] = [];
  // Too many pages are not made; the plan still tells how many there would be.
  const count = rows * columns <= MAX_PAGES ? rows : 0;
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < columns; column++) {
      const [x0, y0] = [column * stepX, row * stepY];
      pages.push({
        width,
        height,
        view: { x0, y0, x1: x0 + tileWidth, y1: y0 + tileHeight },
        x: PAGE_MARGIN,
        y: PAGE_MARGIN,
        drawWidth: roomWidth,
        drawHeight: roomHeight,
        row: row + 1,
        column: column + 1,
      });
    }
  }
  return { pages, rows, columns, scale: layout.percent / 100 };
}

/** The pages that have something on them. */
export function pagesWithContent(drawing: Drawing, plan: PdfPlan): PdfPage[] {
  return plan.pages.filter((page) => hasContent(drawing, page.view));
}

/** How many pages a tiled PDF would have before the empty ones are left out (spec: at most MAX_PAGES). */
export function plannedPages(plan: PdfPlan): number {
  return plan.rows * plan.columns;
}

/**
 * The PDF of a drawing. Tiled pages get a line at the bottom from `label` (which page
 * of how many, its row and column).
 */
export function chartPdf(
  drawing: Drawing,
  layout: PdfLayout,
  title: string,
  label: (page: PdfPage, index: number, count: number) => string,
): TDocumentDefinitions {
  const pages = pagesWithContent(drawing, planPages(drawing, layout));
  const first = pages[0];
  if (!first) throw new Error("nothing to print");
  const content: Content[] = pages.map((page, index) => ({
    stack: [
      {
        svg: svgOf(drawing, page.view),
        width: page.drawWidth,
        height: page.drawHeight,
        margin: [page.x, page.y, 0, 0],
      },
      ...(layout.mode === "tiles"
        ? [
            {
              text: label(page, index, pages.length),
              fontSize: 8,
              color: INK.dimmed,
              absolutePosition: { x: PAGE_MARGIN, y: page.height - PAGE_MARGIN + 9 },
            },
          ]
        : []),
    ],
    ...(index > 0 ? { pageBreak: "before" as const } : {}),
  }));
  return {
    pageSize: { width: first.width, height: first.height },
    pageMargins: [0, 0, 0, 0],
    info: { title },
    content,
    defaultStyle: { font: "Roboto" },
  };
}

/** The size of a PNG of the drawing at `scale`, made smaller if it would be too big. */
export function pngSize(
  drawing: Drawing,
  scale: number,
): { width: number; height: number; scale: number } {
  const bySide = MAX_PNG_SIDE / Math.max(drawing.width, drawing.height);
  const byPixels = Math.sqrt(MAX_PNG_PIXELS / (drawing.width * drawing.height));
  const k = Math.min(scale, bySide, byPixels);
  return {
    width: Math.max(1, Math.round(drawing.width * k)),
    height: Math.max(1, Math.round(drawing.height * k)),
    scale: k,
  };
}
