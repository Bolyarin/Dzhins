import type { TFunction } from "i18next";
import { mediaUrls } from "../../api/media";
import { lifespan } from "../families/relatives";
import type { PersonClan } from "../clans/useClans";
import { boxColor } from "../family/boxClans";
import type { BoxSettings } from "../family/boxSettings";
import { formatName, type NameFormat } from "../people/names";
import { boxContent } from "./boxContent";
import { FAN_CENTRE_FRAME, fanTextWidth, type FanLayout, type FanPlace } from "./fan";
import {
  BOX_WIDTH,
  centreFrame,
  fitText,
  overlaps,
  type Area,
  type ChartLayout,
  type PlacedBox,
} from "./layout";

/** What is exported: a chart of boxes or the fan (spec 7.5). */
export type ExportChart = { kind: "boxes"; layout: ChartLayout } | { kind: "fan"; fan: FanLayout };

/** The light colours of the app: an export is for paper, whatever the theme. */
export const INK = {
  paper: "#ffffff",
  border: "#dee2e6",
  text: "#212529",
  dimmed: "#868e96",
  silhouette: "#f1f3f5",
  accent: "#12b886",
} as const;

const ACCENT_FRAME = `fill="none" stroke="${INK.accent}" stroke-width="3"`;
const FONT = "Roboto, 'Segoe UI', Arial, sans-serif";
/** Room around the chart, and for the title above and the tree and date below it. */
const MARGIN = 32;
const TITLE_HEIGHT = 56;
/** Below the "more" marks that stick out of the last boxes. */
const FOOTER_HEIGHT = 44;

export interface DrawingOptions {
  t: TFunction;
  settings: BoxSettings;
  nameFormat: NameFormat;
  clansOf: (personId: number) => readonly PersonClan[];
  /** The person in the centre, whose box has a frame. */
  centre: number;
  /** Profile photos as data URLs, by their avatar URL; a missing one is a silhouette. */
  photos: ReadonlyMap<string, string>;
  /** Before the partners: "⚭", or "∞" in a PDF, whose font (Roboto) has no "⚭". */
  marriageSign: string;
  /** The title above the chart and the line below it (the tree and the date). */
  title: { title: string; footer: string } | null;
}

/** A piece of the drawing and the area it covers, so that a page leaves out the rest. */
interface Piece {
  area: Area;
  markup: string;
}

/** The whole chart on paper, in its own units (CSS pixels of the normal size). */
export interface Drawing {
  width: number;
  height: number;
  /** Where the chart's own coordinates start. */
  offset: { x: number; y: number };
  /** In chart coordinates, drawn inside the offset. */
  chart: Piece[];
  /** In drawing coordinates: the title and the footer. */
  page: Piece[];
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function text(
  x: number,
  y: number,
  content: string,
  style: { size: number; bold?: boolean; color?: string; anchor?: "middle" | "end" },
): string {
  const attributes = [
    `x="${x}"`,
    `y="${y}"`,
    `font-size="${style.size}"`,
    style.bold ? `font-weight="bold"` : "",
    `fill="${style.color ?? INK.text}"`,
    style.anchor ? `text-anchor="${style.anchor}"` : "",
  ].filter(Boolean);
  return `<text ${attributes.join(" ")}>${escapeXml(content)}</text>`;
}

function moreMark(x: number, y: number, radius: number): string {
  return (
    `<circle cx="${x}" cy="${y}" r="${radius}" fill="${INK.paper}" stroke="${INK.dimmed}"/>` +
    text(x, y + 4, "+", { size: 13, bold: true, color: INK.dimmed, anchor: "middle" })
  );
}

/** The avatar URL a box's photo is read from (the key of `photos`). */
export function photoUrl(box: PlacedBox): string | null {
  const photo = box.person.photo;
  return photo ? mediaUrls.avatar(photo.key, photo.crop) : null;
}

/** A person box as in the chart (spec 6.1), without the marks of selection and the badge. */
function boxMarkup(box: PlacedBox, index: number, options: DrawingOptions): string {
  const { settings, nameFormat, clansOf, t, photos, marriageSign } = options;
  const content = boxContent(box, clansOf(box.person.id), settings, nameFormat, t, marriageSign);
  const { person, height } = box;
  const parts: string[] = [];
  const central = person.id === options.centre;
  if (central) {
    const frame = centreFrame(height);
    parts.push(
      `<rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="${frame.rx}" ${ACCENT_FRAME}/>`,
    );
  }
  parts.push(
    `<rect width="${BOX_WIDTH}" height="${height}" rx="10" fill="${INK.paper}" stroke="${central ? INK.accent : INK.border}"/>`,
  );
  if (content.color !== null) {
    parts.push(
      `<rect x="8" width="${BOX_WIDTH - 16}" height="4" rx="2" fill="${content.color}"${
        person.deceased ? ` opacity="0.45"` : ""
      }/>`,
    );
  }
  const avatar = content.avatar;
  if (avatar) {
    const [cx, cy, r] = [avatar.x + avatar.size / 2, avatar.y + avatar.size / 2, avatar.size / 2];
    const url = photoUrl(box);
    const photo = url ? photos.get(url) : undefined;
    if (photo) {
      // The clip is on a group: pdfmake's SVG drawing ignores it on the image itself.
      const id = `photo${index}`;
      parts.push(
        `<clipPath id="${id}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>`,
        `<g clip-path="url(#${id})"><image href="${photo}" x="${avatar.x}" y="${avatar.y}" width="${avatar.size}" height="${avatar.size}" preserveAspectRatio="xMidYMid slice"/></g>`,
      );
    } else {
      const head = `fill="none" stroke="${INK.dimmed}" stroke-width="2"`;
      parts.push(
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${INK.silhouette}"/>`,
        `<circle cx="${cx}" cy="${avatar.y + 15}" r="6" ${head}/>`,
        `<path d="M${avatar.x + 9},${avatar.y + 33} a11,9 0 0 1 22,0" ${head}/>`,
      );
    }
  }
  parts.push(text(content.textX, content.firstLine, content.nameText, { size: 13, bold: true }));
  for (const { text: line, x, y, dot } of content.lines) {
    if (dot) {
      parts.push(`<circle cx="${dot.x}" cy="${dot.y}" r="${dot.radius}" fill="${dot.color}"/>`);
    }
    parts.push(text(x, y, line, { size: 11, color: INK.dimmed }));
  }
  if (person.deceased) {
    parts.push(text(BOX_WIDTH - 10, 18, "†", { size: 11, color: INK.dimmed, anchor: "end" }));
  }
  if (box.hasMore) parts.push(moreMark(content.more.x, content.more.y, 9));
  return `<g transform="translate(${box.x},${box.y})">${parts.join("")}</g>`;
}

/** A place on the fan as in the chart (spec 6.12). */
function fanMarkup(place: FanPlace, options: DrawingOptions): string {
  const { person } = place;
  if (!person) {
    return `<path d="${place.path}" fill="${INK.paper}" fill-opacity="0.5" stroke="${INK.border}" stroke-dasharray="4 3"/>`;
  }
  const name = formatName(person.name, options.nameFormat) || options.t("people.unnamed");
  const years = lifespan(person.birth, person.death, options.t);
  const width = fanTextWidth(place);
  const nameSize = place.ring === 0 ? 14 : 12;
  const texts =
    place.lines >= 2 && years
      ? [
          text(0, -4, fitText(name, width, nameSize), {
            size: nameSize,
            bold: true,
            anchor: "middle",
          }),
          text(0, 11, fitText(years, width, 11), { size: 11, color: INK.dimmed, anchor: "middle" }),
        ]
      : place.lines >= 1
        ? [
            text(0, 4, fitText(name, width, nameSize), {
              size: nameSize,
              bold: true,
              anchor: "middle",
            }),
          ]
        : [];
  const rotate = place.text.kind === "centre" ? 0 : place.text.rotate;
  const color = boxColor(person.sex, options.clansOf(person.id), options.settings);
  return [
    `<path d="${place.path}" fill="${INK.paper}"/>`,
    color === null
      ? `<path d="${place.path}" fill="${INK.paper}" stroke="${INK.border}" stroke-width="1.5"/>`
      : `<path d="${place.path}" fill="${color}" fill-opacity="${person.deceased ? 0.16 : 0.32}" stroke="${INK.paper}" stroke-width="1.5"/>`,
    `<g transform="translate(${place.x},${place.y}) rotate(${rotate})">${texts.join("")}</g>`,
    place.hasMore ? moreMark(place.more.x, place.more.y, 7) : "",
  ].join("");
}

/** Lays out the whole chart for an export, with the title and the footer if asked. */
export function exportDrawing(chart: ExportChart, options: DrawingOptions): Drawing {
  const bounds = chart.kind === "boxes" ? chart.layout.bounds : chart.fan.bounds;
  const top = options.title ? TITLE_HEIGHT : 0;
  const width = Math.ceil(bounds.width + 2 * MARGIN);
  const height = Math.ceil(bounds.height + 2 * MARGIN + top + (options.title ? FOOTER_HEIGHT : 0));
  const offset = { x: MARGIN - bounds.x, y: MARGIN + top - bounds.y };

  const pieces: Piece[] = [];
  if (chart.kind === "boxes") {
    for (const link of chart.layout.links) {
      pieces.push({
        area: link.area,
        markup: `<path d="${link.path}" fill="none" stroke="${INK.dimmed}" stroke-opacity="0.6" stroke-width="1.5"/>`,
      });
    }
    chart.layout.boxes.forEach((box, index) => {
      pieces.push({
        // With the "more" mark sticking out.
        area: {
          x0: box.x - 10,
          y0: box.y - 10,
          x1: box.x + BOX_WIDTH + 10,
          y1: box.y + box.height + 10,
        },
        markup: boxMarkup(box, index, options),
      });
    });
  } else {
    // The places of the fan overlap the same half disc; each page draws them all.
    const area = {
      x0: bounds.x,
      y0: bounds.y,
      x1: bounds.x + bounds.width,
      y1: bounds.y + bounds.height,
    };
    for (const place of chart.fan.places) pieces.push({ area, markup: fanMarkup(place, options) });
    pieces.push({ area, markup: `<path d="${FAN_CENTRE_FRAME}" ${ACCENT_FRAME}/>` });
  }

  const page: Piece[] = [];
  if (options.title) {
    page.push({
      area: { x0: MARGIN, y0: MARGIN, x1: width - MARGIN, y1: MARGIN + 36 },
      markup: text(MARGIN, MARGIN + 28, options.title.title, { size: 26, bold: true }),
    });
    const y = height - MARGIN - FOOTER_HEIGHT + 36;
    page.push({
      area: { x0: MARGIN, y0: y - 12, x1: width - MARGIN, y1: y + 4 },
      markup: text(MARGIN, y, options.title.footer, { size: 11, color: INK.dimmed }),
    });
  }
  return { width, height, offset, chart: pieces, page };
}

/** The part of a drawing seen through `view` (all of it by default), in its units. */
function visible(drawing: Drawing, view: Area): { chart: Piece[]; page: Piece[] } {
  const { x, y } = drawing.offset;
  const inChart = { x0: view.x0 - x, y0: view.y0 - y, x1: view.x1 - x, y1: view.y1 - y };
  return {
    chart: drawing.chart.filter((piece) => overlaps(piece.area, inChart)),
    page: drawing.page.filter((piece) => overlaps(piece.area, view)),
  };
}

/** The whole drawing as an area. */
export function wholeArea(drawing: Drawing): Area {
  return { x0: 0, y0: 0, x1: drawing.width, y1: drawing.height };
}

/** Whether a part of the drawing has anything on it. */
export function hasContent(drawing: Drawing, view: Area): boolean {
  const { chart, page } = visible(drawing, view);
  return chart.length > 0 || page.length > 0;
}

/** A standalone SVG of the drawing, or of the part of it in `view`. */
export function svgOf(drawing: Drawing, view: Area = wholeArea(drawing)): string {
  const { chart, page } = visible(drawing, view);
  const width = view.x1 - view.x0;
  const height = view.y1 - view.y0;
  const paperArea = {
    x0: Math.max(0, view.x0),
    y0: Math.max(0, view.y0),
    x1: Math.min(drawing.width, view.x1),
    y1: Math.min(drawing.height, view.y1),
  };
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${view.x0} ${view.y0} ${width} ${height}" font-family="${FONT}">`,
    `<rect x="${paperArea.x0}" y="${paperArea.y0}" width="${paperArea.x1 - paperArea.x0}" height="${paperArea.y1 - paperArea.y0}" fill="${INK.paper}"/>`,
    `<g transform="translate(${drawing.offset.x},${drawing.offset.y})">`,
    ...chart.map((piece) => piece.markup),
    `</g>`,
    ...page.map((piece) => piece.markup),
    `</svg>`,
  ].join("\n");
}
