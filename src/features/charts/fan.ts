import type { AncestorNode, PersonBrief } from "../../api/families";
import type { ChartLayout } from "./layout";

/** The radius of the half disc of the person in the middle. */
export const FAN_CENTRE_RADIUS = 100;
/** The frame of the person in the middle, inside the edge, where a selection is drawn. */
export const FAN_CENTRE_FRAME = centreFramePath(FAN_CENTRE_RADIUS - 6, 5);
/** The rings of the first generations, with the texts along the arc. */
const NEAR_RING_WIDTH = 80;
/** The rings further out, with the texts along the radius (names need the room). */
const FAR_RING_WIDTH = 150;
/** Rings up to this one (parents = 1) have the texts along the arc. */
const NEAR_RINGS = 3;
/** Room around the half circle for the "more" marks. */
const MARGIN = 16;

/** How the texts of a place are drawn. */
export type FanText =
  | { kind: "centre" }
  | { kind: "arc"; rotate: number }
  | { kind: "radial"; rotate: number; width: number };

/** A place on the fan: a person or an unknown ancestor (`person` null). */
export interface FanPlace {
  key: string;
  person: PersonBrief | null;
  hasMore: boolean;
  /** 0 for the person in the middle, 1 for the parents, … */
  ring: number;
  /** The SVG path of the place. */
  path: string;
  /** Where the texts go, and how they are turned. */
  x: number;
  y: number;
  text: FanText;
  /** How many lines of text fit: 2 (name and years), 1 (name) or 0. */
  lines: number;
  /** The "more" mark, outside the place. */
  more: { x: number; y: number };
}

export interface FanLayout {
  places: FanPlace[];
  bounds: ChartLayout["bounds"];
}

/** The inner and outer radius of a ring. */
function ringRadii(ring: number): [number, number] {
  if (ring === 0) return [0, FAN_CENTRE_RADIUS];
  const near = Math.min(ring - 1, NEAR_RINGS);
  const far = Math.max(0, ring - 1 - NEAR_RINGS);
  const inner = FAN_CENTRE_RADIUS + near * NEAR_RING_WIDTH + far * FAR_RING_WIDTH;
  return [inner, inner + (ring <= NEAR_RINGS ? NEAR_RING_WIDTH : FAR_RING_WIDTH)];
}

/** A point at a radius and an angle (radians, 0 = up, growing clockwise). */
function point(radius: number, angle: number): [number, number] {
  return [round(radius * Math.sin(angle)), round(-radius * Math.cos(angle))];
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** A half disc cut off at `base` above its middle. */
function centreFramePath(radius: number, base: number): string {
  const x = round(Math.sqrt(radius ** 2 - base ** 2));
  return `M${-x},${-base}A${radius},${radius} 0 0 1 ${x},${-base}Z`;
}

/** The path of a part of a ring between two angles. */
export function ringPath(inner: number, outer: number, from: number, to: number): string {
  const large = to - from > Math.PI ? 1 : 0;
  const [x1, y1] = point(outer, from);
  const [x2, y2] = point(outer, to);
  if (inner <= 0) return `M${x1},${y1}A${outer},${outer} 0 ${large} 1 ${x2},${y2}L0,0Z`;
  const [x3, y3] = point(inner, to);
  const [x4, y4] = point(inner, from);
  return (
    `M${x1},${y1}A${outer},${outer} 0 ${large} 1 ${x2},${y2}` +
    `L${x3},${y3}A${inner},${inner} 0 ${large} 0 ${x4},${y4}Z`
  );
}

/** The father's place first, then the mother's; a lone parent goes by their sex. */
function parentSlots(node: AncestorNode): [AncestorNode | null, AncestorNode | null] {
  const [first, second] = node.parents;
  if (!first) return [null, null];
  if (second) return [first, second];
  return first.person.sex === "female" ? [null, first] : [first, null];
}

/**
 * The fan chart (spec 6.12): the person in a half disc, their ancestors in rings
 * around it, the father's line on the left. `generations` counts the person.
 */
export function layoutFan(root: AncestorNode, generations: number): FanLayout {
  const places: FanPlace[] = [];
  const visit = (node: AncestorNode | null, ring: number, index: number) => {
    if (ring >= generations) return;
    const span = Math.PI / 2 ** ring;
    const from = -Math.PI / 2 + index * span;
    const to = from + span;
    const middle = (from + to) / 2;
    const [inner, outer] = ringRadii(ring);
    const radius = ring === 0 ? FAN_CENTRE_RADIUS * 0.42 : (inner + outer) / 2;
    const [x, y] = ring === 0 ? [0, -radius] : point(radius, middle);
    const degrees = (middle * 180) / Math.PI;
    let text: FanText;
    let lines: number;
    if (ring === 0) {
      text = { kind: "centre" };
      lines = 2;
    } else if (ring <= NEAR_RINGS) {
      text = { kind: "arc", rotate: round(degrees) };
      lines = 2;
    } else {
      // Upright on both halves: outwards on the right, inwards on the left.
      text = {
        kind: "radial",
        rotate: round(middle >= 0 ? degrees - 90 : degrees + 90),
        width: outer - inner - 16,
      };
      // The room across the text: the width of the place in the middle of the ring.
      const across = radius * span;
      lines = across >= 28 ? 2 : across >= 13 ? 1 : 0;
    }
    const [moreX, moreY] = point(outer + 9, middle);
    places.push({
      key: `${ring}:${index}`,
      person: node?.person ?? null,
      hasMore: node?.hasMore ?? false,
      ring,
      path: ringPath(inner, outer, from, to),
      x,
      y,
      text,
      lines,
      more: { x: moreX, y: moreY },
    });
    if (!node) return;
    const [father, mother] = parentSlots(node);
    // Unknown parents are empty places, but only next to a known person.
    visit(father, ring + 1, index * 2);
    visit(mother, ring + 1, index * 2 + 1);
  };
  visit(root, 0, 0);

  const outer = ringRadii(Math.max(0, generations - 1))[1] + MARGIN;
  return {
    places,
    bounds: { x: -outer, y: -outer, width: 2 * outer, height: outer + MARGIN },
  };
}

/** The room along the texts of a place: its width along the arc, or the ring for radial texts. */
export function fanTextWidth(place: FanPlace): number {
  if (place.text.kind === "centre") return FAN_CENTRE_RADIUS * 1.6;
  if (place.text.kind === "radial") return place.text.width;
  const radius = Math.hypot(place.x, place.y);
  return radius * (Math.PI / 2 ** place.ring) - 12;
}

/** Where the check of a chosen person goes: near the outer edge, and no wider than the place. */
export function fanMark(place: FanPlace): { x: number; y: number; radius: number } {
  // Below the texts: above them is the badge of the centre.
  if (place.ring === 0) return { x: 0, y: -14, radius: 8 };
  const span = Math.PI / 2 ** place.ring;
  const angle = -Math.PI / 2 + (Number(place.key.split(":")[1]) + 0.5) * span;
  const distance = ringRadii(place.ring)[1] - 12;
  const [x, y] = point(distance, angle);
  return { x, y, radius: Math.min(8, round((distance * span) / 2)) };
}
