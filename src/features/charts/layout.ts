import { hierarchy, tree } from "d3-hierarchy";
import type { AncestorNode, DescendantNode, PersonBrief } from "../../api/families";

export const BOX_WIDTH = 220;
export const BOX_HEIGHT = 72;
/** Descendant boxes have a line for the partners. */
export const DESCENDANT_BOX_HEIGHT = 88;

const ANCESTOR_GAP_X = 64;
const ANCESTOR_GAP_Y = 16;
const DESCENDANT_GAP_X = 24;
const DESCENDANT_GAP_Y = 64;

/** The charts of the tree (spec 6.11, 6.12). */
export type ChartKind = "ancestors" | "descendants" | "hourglass" | "fan" | "whole";
/** The charts with a chosen number of generations (all but the whole tree). */
export type GenerationChart = Exclude<ChartKind, "whole">;
/** The charts made of boxes in a tidy tree. */
export type TreeChartKind = "ancestors" | "descendants";

/** Where the "more" mark of a box goes: towards the next generation. */
export type MoreAt = "right" | "bottom" | "top";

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
  moreAt: MoreAt;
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
 * Lays out a chart with d3-hierarchy's tidy tree (spec 6.11). Ancestors grow to the
 * right (father above mother), descendants grow downwards.
 */
export function layoutChart(kind: TreeChartKind, root: AncestorNode | DescendantNode): ChartLayout {
  const data =
    kind === "ancestors"
      ? fromAncestors(root as AncestorNode)
      : fromDescendants(root as DescendantNode);
  const boxHeight = kind === "ancestors" ? BOX_HEIGHT : DESCENDANT_BOX_HEIGHT;
  const nodes = hierarchy(data, (d) => d.next);
  const layout = tree<ChartDatum>()
    .nodeSize(
      kind === "ancestors"
        ? [BOX_HEIGHT + ANCESTOR_GAP_Y, BOX_WIDTH + ANCESTOR_GAP_X]
        : [BOX_WIDTH + DESCENDANT_GAP_X, boxHeight + DESCENDANT_GAP_Y],
    )
    .separation((a, b) => (a.parent === b.parent ? 1 : 1.2))(nodes);

  // d3 puts the breadth in x and the depth in y; ancestors swap them.
  const place = (node: { x: number; y: number }) =>
    kind === "ancestors"
      ? { x: node.y, y: node.x - BOX_HEIGHT / 2 }
      : { x: node.x - BOX_WIDTH / 2, y: node.y };

  const keys = new Map<unknown, string>();
  const boxes: PlacedBox[] = [];
  layout.each((node) => {
    const parentKey = node.parent ? keys.get(node.parent) : "";
    const key = `${parentKey}/${node.data.person.id}:${node.parent?.children?.indexOf(node) ?? 0}`;
    keys.set(node, key);
    const { x, y } = place(node);
    boxes.push({
      key,
      person: node.data.person,
      partners: node.data.partners,
      hasMore: node.data.hasMore,
      x,
      y,
      height: boxHeight,
      moreAt: kind === "ancestors" ? "right" : "bottom",
      depth: node.depth,
    });
  });

  const links = layout.links().map((link) => {
    const from = place(link.source);
    const to = place(link.target);
    let path: string;
    if (kind === "ancestors") {
      const x1 = from.x + BOX_WIDTH;
      const y1 = from.y + BOX_HEIGHT / 2;
      const x2 = to.x;
      const y2 = to.y + BOX_HEIGHT / 2;
      const middle = x1 + (x2 - x1) / 2;
      path = `M${x1},${y1}H${middle}V${y2}H${x2}`;
    } else {
      const x1 = from.x + BOX_WIDTH / 2;
      const y1 = from.y + boxHeight;
      const x2 = to.x + BOX_WIDTH / 2;
      const y2 = to.y;
      const middle = y1 + (y2 - y1) / 2;
      path = `M${x1},${y1}V${middle}H${x2}V${y2}`;
    }
    const area = {
      x0: Math.min(from.x, to.x),
      y0: Math.min(from.y, to.y),
      x1: Math.max(from.x, to.x) + BOX_WIDTH,
      y1: Math.max(from.y, to.y) + boxHeight,
    };
    return { key: `${keys.get(link.source)}>${keys.get(link.target)}`, path, area };
  });

  return withBounds(boxes, links, boxHeight);
}

function withBounds(
  boxes: PlacedBox[],
  links: ChartLayout["links"],
  boxHeight: number,
): ChartLayout {
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + BOX_WIDTH));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));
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
 * The hourglass (spec 6.12): the descendant chart below the person and the ancestors
 * above, growing upwards with the father on the left.
 */
export function layoutHourglass(ancestors: AncestorNode, descendants: DescendantNode): ChartLayout {
  const below = layoutChart("descendants", descendants);
  const nodes = hierarchy(ancestors, (d) => d.parents);
  const layout = tree<AncestorNode>()
    .nodeSize([BOX_WIDTH + DESCENDANT_GAP_X, BOX_HEIGHT + DESCENDANT_GAP_Y])
    .separation((a, b) => (a.parent === b.parent ? 1 : 1.2))(nodes);
  // The person's box is the top box of the descendant chart; its x is d3's root (0).
  const root = below.boxes[0];
  const rootX = root ? root.x : -BOX_WIDTH / 2;
  const place = (node: { x: number; depth: number }) => ({
    x: rootX + node.x,
    y: -node.depth * (BOX_HEIGHT + DESCENDANT_GAP_Y),
  });

  const keys = new Map<unknown, string>();
  const boxes = [...below.boxes];
  layout.each((node) => {
    const parentKey = node.parent ? keys.get(node.parent) : "";
    const key = `${parentKey}^${node.data.person.id}:${node.parent?.children?.indexOf(node) ?? 0}`;
    keys.set(node, key);
    if (!node.parent) return;
    const { x, y } = place(node);
    boxes.push({
      key,
      person: node.data.person,
      partners: [],
      hasMore: node.data.hasMore,
      x,
      y,
      height: BOX_HEIGHT,
      moreAt: "top",
      depth: -node.depth,
    });
  });
  const links = [
    ...below.links,
    ...layout.links().map((link) => {
      const child = place(link.source);
      const parent = place(link.target);
      const x1 = child.x + BOX_WIDTH / 2;
      const y1 = child.y;
      const x2 = parent.x + BOX_WIDTH / 2;
      const y2 = parent.y + BOX_HEIGHT;
      const middle = y2 + (y1 - y2) / 2;
      return {
        key: `${keys.get(link.source)}<${keys.get(link.target)}`,
        path: `M${x1},${y1}V${middle}H${x2}V${y2}`,
        area: {
          x0: Math.min(child.x, parent.x),
          y0: parent.y,
          x1: Math.max(child.x, parent.x) + BOX_WIDTH,
          y1: child.y + BOX_HEIGHT,
        },
      };
    }),
  ];
  return withBounds(boxes, links, DESCENDANT_BOX_HEIGHT);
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
