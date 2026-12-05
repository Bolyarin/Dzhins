import type { PersonBrief, WholeTree } from "../../api/families";
import { BOX_HEIGHT, BOX_WIDTH, type ChartLayout, type PlacedBox } from "./layout";

/** Between partners: room for the line of the couple. */
const PARTNER_GAP = 32;
/** Between groups of partners in a row. */
const GROUP_GAP = 48;
const ROW_GAP = 64;
const ROW_HEIGHT = BOX_HEIGHT + ROW_GAP;
/** Heights (from the middle of the gap) of the lines to the children of neighbouring couples. */
const BUS_STAGGER = [0, -10, 10];
/** Rounds of ordering the rows and of moving the groups under their parents. */
const ORDER_SWEEPS = 4;
const PLACE_SWEEPS = 4;

/** People next to each other in a row: one person, or partners side by side. */
interface Group {
  members: number[];
  /** Left edge in chart coordinates. */
  x: number;
}

const groupWidth = (group: Group) =>
  group.members.length * BOX_WIDTH + (group.members.length - 1) * PARTNER_GAP;
const memberOffset = (index: number) => index * (BOX_WIDTH + PARTNER_GAP);

function average(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * The generation of everyone relative to the person: parents -1, children +1, partners
 * the same. Breadth first, so the shorter path wins (spec 6.13).
 */
export function generations(data: WholeTree): Map<number, number> {
  const asChild = new Map<number, WholeTree["families"]>();
  const asPartner = new Map<number, WholeTree["families"]>();
  const push = (map: typeof asChild, id: number, family: WholeTree["families"][number]) => {
    const list = map.get(id);
    if (list) list.push(family);
    else map.set(id, [family]);
  };
  for (const family of data.families) {
    for (const id of family.children) push(asChild, id, family);
    for (const id of family.partners) push(asPartner, id, family);
  }
  const first = data.people[0];
  const generation = new Map<number, number>();
  if (!first) return generation;
  generation.set(first.id, 0);
  const queue = [first.id];
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head] as number;
    const own = generation.get(id) as number;
    const reach = (other: number, value: number) => {
      if (generation.has(other)) return;
      generation.set(other, value);
      queue.push(other);
    };
    for (const family of asChild.get(id) ?? []) {
      for (const parent of family.partners) reach(parent, own - 1);
      for (const sibling of family.children) reach(sibling, own);
    }
    for (const family of asPartner.get(id) ?? []) {
      for (const partner of family.partners) reach(partner, own);
      for (const child of family.children) reach(child, own + 1);
    }
  }
  return generation;
}

/** Partners in the same row become one group, in the order of a walk along the couples. */
function groupRow(row: number[], partnersOf: Map<number, number[]>): Group[] {
  const inRow = new Set(row);
  const placed = new Set<number>();
  const groups: Group[] = [];
  for (const start of row) {
    if (placed.has(start)) continue;
    // All partners reachable in the row, then walk from an end of that chain, so a
    // person with two partners stands between them.
    const component: number[] = [];
    const stack = [start];
    const seen = new Set([start]);
    while (stack.length > 0) {
      const id = stack.pop() as number;
      component.push(id);
      for (const other of partnersOf.get(id) ?? []) {
        if (inRow.has(other) && !seen.has(other)) {
          seen.add(other);
          stack.push(other);
        }
      }
    }
    const degree = (id: number) =>
      (partnersOf.get(id) ?? []).filter((other) => seen.has(other)).length;
    const end = component.find((id) => degree(id) <= 1) ?? start;
    const members: number[] = [];
    const walk = (id: number) => {
      if (placed.has(id)) return;
      placed.add(id);
      members.push(id);
      for (const other of partnersOf.get(id) ?? []) if (seen.has(other)) walk(other);
    };
    walk(end);
    groups.push({ members, x: 0 });
  }
  return groups;
}

/**
 * Lays out the whole tree (spec 6.13): rows by generation, partners side by side, the
 * rows ordered and the groups moved so that children stand under their parents.
 */
export function layoutWhole(data: WholeTree): ChartLayout {
  const byId = new Map<number, PersonBrief>(data.people.map((person) => [person.id, person]));
  const generation = generations(data);

  const partnersOf = new Map<number, number[]>();
  const parentsOf = new Map<number, number[]>();
  const childrenOf = new Map<number, number[]>();
  const add = (map: Map<number, number[]>, key: number, value: number) => {
    const list = map.get(key);
    if (!list) map.set(key, [value]);
    else if (!list.includes(value)) list.push(value);
  };
  for (const family of data.families) {
    for (const a of family.partners) {
      for (const b of family.partners) if (a !== b) add(partnersOf, a, b);
      for (const child of family.children) add(childrenOf, a, child);
    }
    for (const child of family.children) {
      for (const parent of family.partners) add(parentsOf, child, parent);
    }
  }

  // Rows from the oldest generation down.
  const rowsByGeneration = new Map<number, number[]>();
  for (const person of data.people) {
    const value = generation.get(person.id);
    if (value === undefined) continue;
    const row = rowsByGeneration.get(value);
    if (row) row.push(person.id);
    else rowsByGeneration.set(value, [person.id]);
  }
  const levels = [...rowsByGeneration.keys()].sort((a, b) => a - b);
  const rows = levels.map((level) => groupRow(rowsByGeneration.get(level) ?? [], partnersOf));
  const minLevel = levels[0] ?? 0;

  // Order: the groups by the average place of their parents (going down) and of their
  // children (going up), a few times (the barycentre heuristic).
  const position = new Map<number, number>();
  const number = (row: Group[]) => {
    let index = 0;
    for (const group of row) for (const id of group.members) position.set(id, index++);
  };
  rows.forEach(number);
  // Only groups with neighbours in the other row move, among their own places; the
  // others keep theirs (their own index would not compare with the other row's).
  const reorder = (row: Group[], neighbours: Map<number, number[]>, rowLevel: number) => {
    const keyed: { group: Group; key: number; slot: number }[] = [];
    row.forEach((group, slot) => {
      const places = group.members.flatMap((id) =>
        (neighbours.get(id) ?? [])
          .filter((other) => generation.get(other) !== rowLevel)
          .map((other) => position.get(other))
          .filter((value): value is number => value !== undefined),
      );
      const key = average(places);
      if (key !== null) keyed.push({ group, key, slot });
    });
    const slots = keyed.map((item) => item.slot);
    keyed.sort((a, b) => a.key - b.key || a.slot - b.slot);
    keyed.forEach((item, index) => {
      row[slots[index] as number] = item.group;
    });
    number(row);
  };
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep++) {
    for (let r = 1; r < rows.length; r++)
      reorder(rows[r] as Group[], parentsOf, levels[r] as number);
    for (let r = rows.length - 2; r >= 0; r--)
      reorder(rows[r] as Group[], childrenOf, levels[r] as number);
  }
  // Places: packed left to right, then moved towards their parents (going down) and
  // their children (going up), keeping the order and the gaps.
  const centre = new Map<number, number>();
  const note = (row: Group[]) => {
    for (const group of row) {
      group.members.forEach((id, index) =>
        centre.set(id, group.x + memberOffset(index) + BOX_WIDTH / 2),
      );
    }
  };
  for (const row of rows) {
    let x = 0;
    for (const group of row) {
      group.x = x;
      x += groupWidth(group) + GROUP_GAP;
    }
    const shift = (x - GROUP_GAP) / 2;
    for (const group of row) group.x -= shift;
    note(row);
  }
  const settle = (row: Group[], wanted: (group: Group) => number | null) => {
    if (row.length === 0) return;
    const desired = row.map((group) => wanted(group) ?? group.x);
    const widths = row.map(groupWidth);
    const left = desired.slice();
    for (let i = 1; i < row.length; i++) {
      left[i] = Math.max(
        desired[i] as number,
        (left[i - 1] as number) + (widths[i - 1] as number) + GROUP_GAP,
      );
    }
    const right = desired.slice();
    for (let i = row.length - 2; i >= 0; i--) {
      right[i] = Math.min(
        desired[i] as number,
        (right[i + 1] as number) - (widths[i] as number) - GROUP_GAP,
      );
    }
    row.forEach((group, i) => {
      group.x = ((left[i] as number) + (right[i] as number)) / 2;
    });
    note(row);
  };
  // The left edge that puts the members over (or under) the people they belong with.
  const towards = (group: Group, neighbours: Map<number, number[]>, level: number) => {
    const wishes: number[] = [];
    group.members.forEach((id, index) => {
      const others = (neighbours.get(id) ?? [])
        .filter((other) => generation.get(other) !== level)
        .map((other) => centre.get(other))
        .filter((value): value is number => value !== undefined);
      const target = average(others);
      if (target === null) return;
      // Children hang from the middle of the couple, not from one partner.
      const partnerIndex = group.members.findIndex(
        (other, otherIndex) =>
          otherIndex !== index &&
          (partnersOf.get(id) ?? []).includes(other) &&
          Math.abs(otherIndex - index) === 1,
      );
      const anchor =
        neighbours === childrenOf && partnerIndex >= 0
          ? (memberOffset(index) + memberOffset(partnerIndex)) / 2 + BOX_WIDTH / 2
          : memberOffset(index) + BOX_WIDTH / 2;
      wishes.push(target - anchor);
    });
    return average(wishes);
  };
  for (let sweep = 0; sweep < PLACE_SWEEPS; sweep++) {
    for (let r = 1; r < rows.length; r++) {
      const level = levels[r] as number;
      settle(rows[r] as Group[], (group) => towards(group, parentsOf, level));
    }
    for (let r = rows.length - 2; r >= 0; r--) {
      const level = levels[r] as number;
      settle(rows[r] as Group[], (group) => towards(group, childrenOf, level));
    }
  }

  const boxes: PlacedBox[] = [];
  const at = new Map<number, { x: number; y: number }>();
  rows.forEach((row, r) => {
    const y = r * ROW_HEIGHT;
    for (const group of row) {
      group.members.forEach((id, index) => {
        const person = byId.get(id);
        if (!person) return;
        const x = group.x + memberOffset(index);
        at.set(id, { x, y });
        boxes.push({
          key: String(id),
          person,
          partners: [],
          hasMore: false,
          x,
          y,
          height: BOX_HEIGHT,
          moreAt: "bottom",
          depth: (levels[r] as number) - minLevel,
        });
      });
    }
  });

  const links: ChartLayout["links"] = [];
  const area = (points: [number, number][]) => ({
    x0: Math.min(...points.map((p) => p[0])),
    y0: Math.min(...points.map((p) => p[1])),
    x1: Math.max(...points.map((p) => p[0])),
    y1: Math.max(...points.map((p) => p[1])),
  });
  // Where the lines to the children start: the middle of the couple's line, or the
  // bottom of a lone parent.
  const anchors: { family: WholeTree["families"][number]; anchor: [number, number] }[] = [];
  for (const family of data.families) {
    const partners = family.partners
      .map((id) => at.get(id))
      .filter((p): p is { x: number; y: number } => p !== undefined)
      .sort((a, b) => a.x - b.x);
    const [first, second] = partners;
    if (first && second) {
      // The line of the couple, between the facing sides of the two boxes.
      const y1 = first.y + BOX_HEIGHT / 2;
      const y2 = second.y + BOX_HEIGHT / 2;
      const x1 = first.x + BOX_WIDTH;
      const x2 = second.x;
      links.push({
        key: `couple:${family.id}`,
        path: `M${x1},${y1}L${x2},${y2}`,
        area: area([
          [x1, y1],
          [x2, y2],
        ]),
      });
      anchors.push({ family, anchor: [(x1 + x2) / 2, (y1 + y2) / 2] });
    } else if (first) {
      anchors.push({ family, anchor: [first.x + BOX_WIDTH / 2, first.y + BOX_HEIGHT] });
    }
  }
  // Couples next to each other in a row get their lines to the children at slightly
  // different heights, so that the lines of two couples do not merge.
  anchors.sort((a, b) => a.anchor[1] - b.anchor[1] || a.anchor[0] - b.anchor[0]);
  let previousRow = Number.NaN;
  let inRow = 0;
  for (const { family, anchor } of anchors) {
    inRow = anchor[1] === previousRow ? inRow + 1 : 0;
    previousRow = anchor[1];
    const stagger = BUS_STAGGER[inRow % BUS_STAGGER.length] as number;
    for (const child of family.children) {
      const to = at.get(child);
      if (!to) continue;
      const cx = to.x + BOX_WIDTH / 2;
      const bus = to.y - ROW_GAP / 2 + stagger;
      links.push({
        key: `child:${family.id}:${child}`,
        path: `M${anchor[0]},${anchor[1]}V${bus}H${cx}V${to.y}`,
        area: area([anchor, [anchor[0], bus], [cx, bus], [cx, to.y]]),
      });
    }
  }

  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + BOX_WIDTH));
  const maxY = Math.max(...boxes.map((b) => b.y + BOX_HEIGHT));
  return {
    boxes,
    links,
    width: maxX - minX,
    height: maxY - minY,
    boxHeight: BOX_HEIGHT,
    bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
  };
}
