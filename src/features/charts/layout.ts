import { hierarchy, tree } from "d3-hierarchy";
import type { AncestorNode, DescendantNode, PersonBrief } from "../../api/families";

export const BOX_WIDTH = 220;
export const BOX_HEIGHT = 72;
/** Descendant boxes have a line for the partners. */
export const DESCENDANT_BOX_HEIGHT = 88;

/** Between boxes of a generation: beside each other in a row, one under another in a column. */
const ROW_GAP = 24;
const COLUMN_GAP = 16;
/** Between generations: room for the lines. */
const GENERATION_GAP = 64;

/** The charts of the tree (spec 6.11, 6.12). */
export type ChartKind = "ancestors" | "descendants" | "hourglass" | "fan" | "whole";
/** The charts with a chosen number of generations (all but the whole tree). */
export type GenerationChart = Exclude<ChartKind, "whole">;
/** The charts made of boxes in a tidy tree. */
export type TreeChartKind = "ancestors" | "descendants";

/** The charts with a direction (spec 6.1). */
export type DirectedChart = Exclude<ChartKind, "fan">;

/** A side of a chart or of a box. */
export type Side = "top" | "bottom" | "left" | "right";

/** Where the oldest generation is at first (spec 6.11–6.13). */
export const DEFAULT_OLDEST: Record<DirectedChart, Side> = {
  ancestors: "right",
  descendants: "top",
  hourglass: "top",
  whole: "top",
};

const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** The side of the youngest generation. */
export const youngestSide = (oldest: Side): Side => OPPOSITE[oldest];

/** A rectangle in chart coordinates. */
export interface Area {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Whether two rectangles overlap. */
export function overlaps(a: Area, b: Area): boolean {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}

/** A box placed on the chart (top-left corner). */
export interface PlacedBox {
  /** Unique on the chart (a person can appear twice in a pedigree). */
  key: string;
  person: PersonBrief;
  partners: PersonBrief[];
  hasMore: boolean;
  x: number;
  y: number;
  /** Descendant boxes are taller: they have a line for the partners. */
  height: number;
  /** Where the "more" mark goes: towards the next generation. */
  moreAt: Side;
  depth: number;
}

export interface ChartLayout {
  boxes: PlacedBox[];
  /** SVG paths of the lines between the boxes. */
  links: { key: string; path: string; area: Area }[];
  width: number;
  height: number;
  boxHeight: number;
  /** Bounds of everything, for "fit to screen". */
  bounds: { x: number; y: number; width: number; height: number };
}

/**
 * Turns a layout to its direction (spec 6.1). A layout is computed along the generations
 * (`b`, the breadth) and across them (`d`, the depth, from the oldest to the youngest);
 * the frame gives the size of the upright boxes that way and the places on the chart.
 */
export interface Frame {
  /** The size of a box along its generation. */
  breadth: (height: number) => number;
  /** The size of a box across the generations. */
  depth: (height: number) => number;
  /** The top-left corner of a box from its smallest `b` and `d`. */
  box: (b: number, d: number, height: number) => { x: number; y: number };
  /** A line through points given as `b` and `d`. */
  line: (points: [b: number, d: number][]) => { path: string; area: Area };
}

/** The frame that keeps a box of this height at `d = 0` in its place in every direction. */
export function frameOf(oldest: Side, centreHeight: number): Frame {
  const rows = oldest === "top" || oldest === "bottom";
  const mirrored = oldest === "bottom" || oldest === "right";
  const breadth = (height: number) => (rows ? BOX_WIDTH : height);
  const depth = (height: number) => (rows ? height : BOX_WIDTH);
  const extent = depth(centreHeight);
  const place = (b: number, d: number, size: number) => {
    const across = mirrored ? extent - d - size : d;
    return rows ? { x: b, y: across } : { x: across, y: b };
  };
  return {
    breadth,
    depth,
    box: (b, d, height) => place(b, d, depth(height)),
    line: (points) => {
      const corners = points.map(([b, d]) => place(b, d, 0));
      const xs = corners.map((corner) => corner.x);
      const ys = corners.map((corner) => corner.y);
      const path = corners.map(({ x, y }, index) => {
        const previous = corners[index - 1];
        if (!previous) return `M${x},${y}`;
        if (previous.y === y) return `H${x}`;
        return previous.x === x ? `V${y}` : `L${x},${y}`;
      });
      return {
        path: path.join(""),
        area: {
          x0: Math.min(...xs),
          y0: Math.min(...ys),
          x1: Math.max(...xs),
          y1: Math.max(...ys),
        },
      };
    },
  };
}

interface ChartDatum {
  person: PersonBrief;
  partners: PersonBrief[];
  hasMore: boolean;
  next: ChartDatum[];
}

function fromAncestors(node: AncestorNode): ChartDatum {
  return {
    person: node.person,
    partners: [],
    hasMore: node.hasMore,
    next: node.parents.map(fromAncestors),
  };
}

function fromDescendants(node: DescendantNode): ChartDatum {
  return {
    person: node.person,
    partners: node.partners,
    hasMore: node.hasMore,
    next: node.children.map(fromDescendants),
  };
}

/**
 * Lays out one tree with d3-hierarchy's tidy tree, from the person at `d = 0` towards the
 * older or the younger generations. The father (or the first child) has the smaller `b`.
 */
function growTree(
  data: ChartDatum,
  towards: "older" | "younger",
  oldest: Side,
  height: number,
  frame: Frame,
): Pick<ChartLayout, "boxes" | "links"> {
  const older = towards === "older";
  const boxBreadth = frame.breadth(height);
  const boxDepth = frame.depth(height);
  const gap = oldest === "top" || oldest === "bottom" ? ROW_GAP : COLUMN_GAP;
  const step = boxDepth + GENERATION_GAP;
  const nodes = hierarchy(data, (d) => d.next);
  // d3 puts the breadth (of the middle of a box) in x and the depth in y.
  const layout = tree<ChartDatum>()
    .nodeSize([boxBreadth + gap, step])
    .separation((a, b) => (a.parent === b.parent ? 1 : 1.2))(nodes);
  const depthOf = (node: { depth: number }) => (older ? 0 - node.depth * step : node.depth * step);

  // The two halves of the hourglass have different keys.
  const sign = older ? "^" : "/";
  const keys = new Map<unknown, string>();
  const boxes: PlacedBox[] = [];
  layout.each((node) => {
    const parentKey = node.parent ? keys.get(node.parent) : "";
    const key = `${parentKey}${sign}${node.data.person.id}:${node.parent?.children?.indexOf(node) ?? 0}`;
    keys.set(node, key);
    boxes.push({
      key,
      person: node.data.person,
      partners: node.data.partners,
      hasMore: node.data.hasMore,
      ...frame.box(node.x - boxBreadth / 2, depthOf(node), height),
      height,
      moreAt: older ? oldest : youngestSide(oldest),
      depth: node.depth,
    });
  });

  // From the facing edges of the two boxes, turning in the middle of the gap.
  const links = layout.links().map(({ source, target }) => {
    const from = depthOf(source) + (older ? 0 : boxDepth);
    const to = depthOf(target) + (older ? boxDepth : 0);
    const middle = (from + to) / 2;
    return {
      key: `${keys.get(source)}>${keys.get(target)}`,
      ...frame.line([
        [source.x, from],
        [source.x, middle],
        [target.x, middle],
        [target.x, to],
      ]),
    };
  });
  return { boxes, links };
}

/**
 * The ancestors or the descendants of a person (spec 6.11), with the oldest generation
 * on the chosen side.
 */
export function layoutChart(
  kind: TreeChartKind,
  root: AncestorNode | DescendantNode,
  oldest: Side = DEFAULT_OLDEST[kind],
): ChartLayout {
  const ancestors = kind === "ancestors";
  const height = ancestors ? BOX_HEIGHT : DESCENDANT_BOX_HEIGHT;
  const { boxes, links } = growTree(
    ancestors ? fromAncestors(root as AncestorNode) : fromDescendants(root as DescendantNode),
    ancestors ? "older" : "younger",
    oldest,
    height,
    frameOf(oldest, height),
  );
  return withBounds(boxes, links, height);
}

// Not Math.min(...values): a big tree has more values than a call can take.
const least = (values: number[]) => values.reduce((a, b) => Math.min(a, b), Infinity);
const most = (values: number[]) => values.reduce((a, b) => Math.max(a, b), -Infinity);

/** A finished layout with the bounds of its boxes and lines (a line can stick out). */
export function withBounds(
  boxes: PlacedBox[],
  links: ChartLayout["links"],
  boxHeight: number,
): ChartLayout {
  const minX = least([...boxes.map((b) => b.x), ...links.map((l) => l.area.x0)]);
  const minY = least([...boxes.map((b) => b.y), ...links.map((l) => l.area.y0)]);
  const maxX = most([...boxes.map((b) => b.x + BOX_WIDTH), ...links.map((l) => l.area.x1)]);
  const maxY = most([...boxes.map((b) => b.y + b.height), ...links.map((l) => l.area.y1)]);
  return {
    boxes,
    links,
    width: maxX - minX,
    height: maxY - minY,
    boxHeight,
    bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
  };
}

/**
 * The hourglass (spec 6.12): the ancestors on the chosen side of the person and the
 * descendants on the opposite one.
 */
export function layoutHourglass(
  ancestors: AncestorNode,
  descendants: DescendantNode,
  oldest: Side = DEFAULT_OLDEST.hourglass,
): ChartLayout {
  const frame = frameOf(oldest, DESCENDANT_BOX_HEIGHT);
  const younger = growTree(
    fromDescendants(descendants),
    "younger",
    oldest,
    DESCENDANT_BOX_HEIGHT,
    frame,
  );
  const older = growTree(fromAncestors(ancestors), "older", oldest, BOX_HEIGHT, frame);
  // The person is in both halves; the box is the one with the partners.
  const parents = older.boxes
    .filter((box) => box.depth > 0)
    .map((box) => ({ ...box, depth: -box.depth }));
  return withBounds(
    [...younger.boxes, ...parents],
    [...younger.links, ...older.links],
    DESCENDANT_BOX_HEIGHT,
  );
}

/** The 3 px frame around the box of the person in the centre, in the box's coordinates. */
export function centreFrame(height: number) {
  return { x: -1.5, y: -1.5, width: BOX_WIDTH + 3, height: height + 3, rx: 11.5 };
}

/** The scale and offset that fit the bounds into a viewport, never above 1. */
export function fitTransform(
  bounds: ChartLayout["bounds"],
  viewport: { width: number; height: number },
  padding = 32,
): { x: number; y: number; k: number } {
  const k = Math.max(
    0.0001,
    Math.min(
      1,
      (viewport.width - 2 * padding) / Math.max(1, bounds.width),
      (viewport.height - 2 * padding) / Math.max(1, bounds.height),
    ),
  );
  return {
    k,
    x: (viewport.width - bounds.width * k) / 2 - bounds.x * k,
    y: (viewport.height - bounds.height * k) / 2 - bounds.y * k,
  };
}

/** Cuts a text that would not fit a width (an estimate; SVG text does not wrap). */
export function fitText(text: string, width: number, fontSize: number): string {
  const max = Math.max(1, Math.floor(width / (fontSize * 0.56)));
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
