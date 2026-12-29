import type { PersonBrief, WholeTree } from "../../api/families";
import {
  BOX_HEIGHT,
  DEFAULT_OLDEST,
  frameOf,
  withBounds,
  youngestSide,
  type ChartLayout,
  type PlacedBox,
  type Side,
} from "./layout";

/** Between partners: room for the line of the couple. */
const PARTNER_GAP = 32;
/** Between groups of partners in a row. */
const GROUP_GAP = 48;
const ROW_GAP = 64;
/** Places (from the middle of the gap) of the lines to the children of neighbouring couples. */
const BUS_STAGGER = [0, -10, 10];
/** Above siblings with unknown parents: their line, closer than the lines of the couples, and its stub. */
const SIBLING_BUS = 12;
const SIBLING_STUB = 6;
/** Between the lines of such families that overlap in a row; more than a stub. */
const SIBLING_LANE = 10;
/** The least space between a stub and the lines of others that come down to the row. */
const STUB_CLEAR = 12;
/** Rounds of ordering the rows and of moving the groups under their parents. */
const ORDER_SWEEPS = 4;
const PLACE_SWEEPS = 4;

// A row is a generation. It is a column on the chart when the oldest generation is on the
// left or on the right; the places below are along the row (`b`) and across the rows
// (`d`), and the frame turns them at the end.

/** People next to each other in a row: one person, or partners side by side. */
interface Group {
  members: number[];
  /** Where the group starts along the row. */
  b: number;
}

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
    groups.push({ members, b: 0 });
  }
  return groups;
}

/**
 * The groups of a row in units that move together: siblings with unknown parents (a family
 * without partners, spec 6.13) with their partners, or a single group. `siblings` are those
 * of each such family in the row, by birth.
 */
function siblingUnits(row: Group[], siblings: number[][]): Group[][] {
  if (siblings.length === 0) return row.map((group) => [group]);
  const groupOf = new Map<number, Group>();
  for (const group of row) for (const id of group.members) groupOf.set(id, group);
  const familiesOf = new Map<Group, number[][]>();
  for (const family of siblings) {
    for (const id of family) {
      const group = groupOf.get(id) as Group;
      const list = familiesOf.get(group);
      if (!list) familiesOf.set(group, [family]);
      else if (!list.includes(family)) list.push(family);
    }
  }
  const joins = (group: Group) => (familiesOf.get(group)?.length ?? 0) > 1;
  const placed = new Set<Group>();
  const walked = new Set<number[]>();
  const walk = (family: number[], unit: Group[]) => {
    walked.add(family);
    const groups = [...new Set(family.map((id) => groupOf.get(id) as Group))];
    // A couple of two such families stands between them: after its own siblings, before
    // those of the other family.
    for (const group of [...groups.filter((g) => !joins(g)), ...groups.filter(joins)]) {
      if (placed.has(group)) continue;
      placed.add(group);
      unit.push(group);
      for (const next of familiesOf.get(group) ?? []) {
        if (walked.has(next)) continue;
        const own = group.members.findIndex((id) => family.includes(id));
        if (own > group.members.findIndex((id) => next.includes(id))) group.members.reverse();
        walk(next, unit);
      }
    }
  };
  // Families joined through couples start from an end of the chain.
  const starts = new Map<Group, number[]>();
  const seen = new Set<number[]>();
  for (const first of siblings) {
    if (seen.has(first)) continue;
    seen.add(first);
    const joined = [first];
    for (const family of joined) {
      for (const id of family) {
        for (const next of familiesOf.get(groupOf.get(id) as Group) ?? []) {
          if (seen.has(next)) continue;
          seen.add(next);
          joined.push(next);
        }
      }
    }
    const end =
      joined.find(
        (family) => new Set(family.map((id) => groupOf.get(id) as Group).filter(joins)).size <= 1,
      ) ?? first;
    for (const family of joined) for (const id of family) starts.set(groupOf.get(id) as Group, end);
  }
  const units: Group[][] = [];
  for (const group of row) {
    if (placed.has(group)) continue;
    const start = starts.get(group);
    const unit: Group[] = [];
    if (start) walk(start, unit);
    else unit.push(group);
    units.push(unit);
  }
  return units;
}

/** Where a person is: the start along the row, the row and the group. */
interface Spot {
  b: number;
  r: number;
  group: Group;
}

/** The horizontal part of a line in a row; lane 0 is the closest to the boxes. */
interface Span {
  from: number;
  to: number;
  lane: number;
}

/** The line that joins siblings with unknown parents; `b` are middles of boxes. */
interface SiblingLine {
  family: WholeTree["families"][number];
  siblings: { id: number; b: number; r: number }[];
  /** The row of the oldest generation, with the stub. */
  top: number;
  stub: number;
  /** Where the line goes down to siblings in other rows (reached by a shorter path). */
  beside: number;
  /** The horizontal part in each row. */
  spans: Map<number, Span>;
}

/** Different lanes for lines that overlap; the shorter ones are closer to the boxes. */
function setLanes(spans: Span[]) {
  spans.sort((a, b) => a.to - a.from - (b.to - b.from) || a.from - b.from);
  spans.forEach((span, index) => {
    const taken = new Set<number>();
    for (const other of spans.slice(0, index)) {
      if (other.from <= span.to && span.from <= other.to) taken.add(other.lane);
    }
    while (taken.has(span.lane)) span.lane++;
  });
}

/**
 * The lines of the families without partners (spec 6.13). Lines that overlap in a row are
 * in different lanes, and no stub is at a line that comes down to someone else.
 */
function siblingLines(
  families: WholeTree["families"],
  spots: Map<number, Spot>,
  boxBreadth: number,
  groupWidth: (group: Group) => number,
): SiblingLine[] {
  const lines: SiblingLine[] = [];
  // The families of the lines that come down in each row, by place in steps of STUB_CLEAR.
  type Family = WholeTree["families"][number];
  const drops = new Map<number, Map<number, { b: number; family: Family }[]>>();
  const drop = (r: number, b: number, family: Family) => {
    const row = drops.get(r) ?? new Map<number, { b: number; family: Family }[]>();
    drops.set(r, row);
    const step = Math.floor(b / STUB_CLEAR);
    const list = row.get(step);
    if (list) list.push({ b, family });
    else row.set(step, [{ b, family }]);
  };
  const besideGroup = new Map<Group, number>();
  for (const family of families) {
    const siblings: SiblingLine["siblings"] = [];
    let last: Spot | undefined;
    for (const id of family.children) {
      const spot = spots.get(id);
      if (!spot) continue;
      const b = spot.b + boxBreadth / 2;
      siblings.push({ id, b, r: spot.r });
      drop(spot.r, b, family);
      if (!last || spot.r < last.r || (spot.r === last.r && spot.b > last.b)) last = spot;
    }
    if (family.partners.length > 0 || siblings.length < 2 || !last) continue;
    const top = last.r;
    const lowest = siblings.reduce((r, sibling) => Math.max(r, sibling.r), top);
    let beside = Number.NaN;
    if (lowest > top) {
      // After the whole group, because the line of a couple to its children is inside it.
      const before = besideGroup.get(last.group) ?? 0;
      besideGroup.set(last.group, before + 1);
      beside = last.group.b + groupWidth(last.group) + Math.min(12 + before * 8, GROUP_GAP - 8);
      for (let r = top; r <= lowest; r++) drop(r, beside, family);
    }
    lines.push({ family, siblings, top, stub: 0, beside, spans: new Map() });
  }

  const spansAt = new Map<number, Span[]>();
  for (const line of lines) {
    const inTop = line.siblings.filter(({ r }) => r === line.top).map(({ b }) => b);
    const middle = (Math.min(...inTop) + Math.max(...inTop)) / 2;
    const row = drops.get(line.top);
    const free = (b: number) => {
      const step = Math.floor(b / STUB_CLEAR);
      return ![step - 1, step, step + 1].some((near) =>
        row
          ?.get(near)
          ?.some((other) => other.family !== line.family && Math.abs(other.b - b) < STUB_CLEAR),
      );
    };
    line.stub = [0, 1, -1, 2, -2].map((step) => middle + step * STUB_CLEAR).find(free) ?? middle;
    for (const r of new Set(line.siblings.map((sibling) => sibling.r))) {
      const places = line.siblings.filter((sibling) => sibling.r === r).map(({ b }) => b);
      if (r === line.top) places.push(line.stub);
      if (!Number.isNaN(line.beside)) places.push(line.beside);
      const span = { from: Math.min(...places), to: Math.max(...places), lane: 0 };
      line.spans.set(r, span);
      const list = spansAt.get(r);
      if (list) list.push(span);
      else spansAt.set(r, [span]);
    }
  }
  for (const spans of spansAt.values()) {
    spans.sort((a, b) => a.from - b.from);
    for (let start = 0; start < spans.length;) {
      // The lines that overlap, directly or through others.
      let end = start;
      let to = -Infinity;
      while (end < spans.length && (end === start || (spans[end] as Span).from <= to)) {
        to = Math.max(to, (spans[end] as Span).to);
        end++;
      }
      setLanes(spans.slice(start, end));
      start = end;
    }
  }
  return lines;
}

/**
 * Lays out the whole tree (spec 6.13): rows by generation, partners side by side, the
 * rows ordered and the groups moved so that children stand under their parents. Siblings
 * with unknown parents stay together under a line of their own. The oldest generation is
 * on the chosen side.
 */
export function layoutWhole(data: WholeTree, oldest: Side = DEFAULT_OLDEST.whole): ChartLayout {
  const frame = frameOf(oldest, BOX_HEIGHT);
  const boxBreadth = frame.breadth(BOX_HEIGHT);
  const boxDepth = frame.depth(BOX_HEIGHT);
  const groupWidth = (group: Group) =>
    group.members.length * boxBreadth + (group.members.length - 1) * PARTNER_GAP;
  const memberOffset = (index: number) => index * (boxBreadth + PARTNER_GAP);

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
  const siblingsAt = new Map<number, number[][]>();
  for (const family of data.families) {
    if (family.partners.length > 0) continue;
    const byLevel = new Map<number, number[]>();
    for (const id of family.children) {
      const level = generation.get(id);
      if (level !== undefined && byId.has(id)) add(byLevel, level, id);
    }
    for (const [level, ids] of byLevel) {
      if (ids.length < 2) continue;
      const list = siblingsAt.get(level);
      if (list) list.push(ids);
      else siblingsAt.set(level, [ids]);
    }
  }
  const unitRows = levels.map((level) =>
    siblingUnits(
      groupRow(rowsByGeneration.get(level) ?? [], partnersOf),
      siblingsAt.get(level) ?? [],
    ),
  );
  const minLevel = levels[0] ?? 0;

  // Order: the groups by the average place of their parents (going down) and of their
  // children (going up), a few times (the barycentre heuristic).
  const position = new Map<number, number>();
  const number = (row: Group[][]) => {
    let index = 0;
    for (const group of row.flat()) for (const id of group.members) position.set(id, index++);
  };
  unitRows.forEach(number);
  // Only units with neighbours in the other row move, among their own places; the
  // others keep theirs (their own index would not compare with the other row's).
  const reorder = (row: Group[][], neighbours: Map<number, number[]>, rowLevel: number) => {
    const keyed: { unit: Group[]; key: number; slot: number }[] = [];
    row.forEach((unit, slot) => {
      const members = unit.flatMap((group) => group.members);
      const places = members.flatMap((id) =>
        (neighbours.get(id) ?? [])
          .filter((other) => generation.get(other) !== rowLevel)
          .map((other) => position.get(other))
          .filter((value): value is number => value !== undefined),
      );
      const key = average(places);
      if (key !== null) keyed.push({ unit, key, slot });
    });
    const slots = keyed.map((item) => item.slot);
    keyed.sort((a, b) => a.key - b.key || a.slot - b.slot);
    keyed.forEach((item, index) => {
      row[slots[index] as number] = item.unit;
    });
    number(row);
  };
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep++) {
    for (let r = 1; r < unitRows.length; r++)
      reorder(unitRows[r] as Group[][], parentsOf, levels[r] as number);
    for (let r = unitRows.length - 2; r >= 0; r--)
      reorder(unitRows[r] as Group[][], childrenOf, levels[r] as number);
  }
  const rows = unitRows.map((row) => row.flat());
  /** The siblings with unknown parents of a group, itself included. */
  const unitOf = new Map<Group, Group[]>();
  for (const unit of unitRows.flat()) {
    if (unit.length > 1) for (const group of unit) unitOf.set(group, unit);
  }
  // Places: packed one after another, then moved towards their parents (going down) and
  // their children (going up), keeping the order and the gaps.
  const centre = new Map<number, number>();
  const note = (row: Group[]) => {
    for (const group of row) {
      group.members.forEach((id, index) =>
        centre.set(id, group.b + memberOffset(index) + boxBreadth / 2),
      );
    }
  };
  for (const row of rows) {
    let b = 0;
    for (const group of row) {
      group.b = b;
      b += groupWidth(group) + GROUP_GAP;
    }
    const shift = (b - GROUP_GAP) / 2;
    for (const group of row) group.b -= shift;
    note(row);
  }
  const settle = (row: Group[], wanted: (group: Group) => number | null) => {
    if (row.length === 0) return;
    const widths = row.map(groupWidth);
    const wishes = row.map(wanted);
    const desired = row.map((group, i) => wishes[i] ?? group.b);
    // A sibling with unknown parents and no wish stays next to the one who has a wish.
    const follow = (i: number, from: number) => {
      const [group, other] = [row[i], row[from]] as [Group, Group | undefined];
      const unit = unitOf.get(group);
      if (!other || !unit || wishes[i] != null || wishes[from] == null) return;
      if (unitOf.get(other) !== unit) return;
      wishes[i] = desired[i] =
        from < i
          ? (desired[from] as number) + (widths[from] as number) + GROUP_GAP
          : (desired[from] as number) - (widths[i] as number) - GROUP_GAP;
    };
    for (let i = 1; i < row.length; i++) follow(i, i - 1);
    for (let i = row.length - 2; i >= 0; i--) follow(i, i + 1);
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
      group.b = ((left[i] as number) + (right[i] as number)) / 2;
    });
    note(row);
  };
  // The start of the group that puts the members over (or under) the people they belong with.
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
          ? (memberOffset(index) + memberOffset(partnerIndex)) / 2 + boxBreadth / 2
          : memberOffset(index) + boxBreadth / 2;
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

  const spots = new Map<number, Spot>();
  rows.forEach((row, r) => {
    for (const group of row) {
      group.members.forEach((id, index) =>
        spots.set(id, { b: group.b + memberOffset(index), r, group }),
      );
    }
  });
  const siblingsLines = siblingLines(data.families, spots, boxBreadth, groupWidth);
  // More room above a row where such lines overlap, so that they stay under those of the couples.
  const extra = rows.map(() => 0);
  for (const { spans } of siblingsLines) {
    for (const [r, { lane }] of spans) {
      extra[r] = Math.max(extra[r] as number, lane * SIBLING_LANE);
    }
  }
  const depths: number[] = [];
  rows.forEach((_, r) => {
    depths.push(
      r === 0 ? 0 : (depths[r - 1] as number) + boxDepth + ROW_GAP + (extra[r] as number),
    );
  });

  const boxes: PlacedBox[] = [];
  const at = new Map<number, { b: number; d: number }>();
  rows.forEach((row, r) => {
    const d = depths[r] as number;
    for (const group of row) {
      group.members.forEach((id, index) => {
        const person = byId.get(id);
        if (!person) return;
        const b = group.b + memberOffset(index);
        at.set(id, { b, d });
        boxes.push({
          key: String(id),
          person,
          partners: [],
          hasMore: false,
          ...frame.box(b, d, BOX_HEIGHT),
          height: BOX_HEIGHT,
          moreAt: youngestSide(oldest),
          depth: (levels[r] as number) - minLevel,
        });
      });
    }
  });

  const links: ChartLayout["links"] = [];
  // Where the lines to the children start: the middle of the couple's line, or the
  // edge of a lone parent.
  const anchors: { family: WholeTree["families"][number]; anchor: [number, number] }[] = [];
  for (const family of data.families) {
    const partners = family.partners
      .map((id) => at.get(id))
      .filter((p): p is { b: number; d: number } => p !== undefined)
      .sort((p, q) => p.b - q.b);
    const [first, second] = partners;
    if (first && second) {
      // The line of the couple, between the facing sides of the two boxes.
      const start: [number, number] = [first.b + boxBreadth, first.d + boxDepth / 2];
      const end: [number, number] = [second.b, second.d + boxDepth / 2];
      links.push({ key: `couple:${family.id}`, ...frame.line([start, end]) });
      anchors.push({ family, anchor: [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2] });
    } else if (first) {
      anchors.push({ family, anchor: [first.b + boxBreadth / 2, first.d + boxDepth] });
    }
  }
  // Couples next to each other in a row get their lines to the children at slightly
  // different places in the gap, so that the lines of two couples do not merge.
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
      const middle = to.b + boxBreadth / 2;
      const bus = to.d - (extra[spots.get(child)?.r ?? 0] as number) - ROW_GAP / 2 + stagger;
      links.push({
        key: `child:${family.id}:${child}`,
        ...frame.line([anchor, [anchor[0], bus], [middle, bus], [middle, to.d]]),
      });
    }
  }

  // Siblings with unknown parents: a line above them with a short stub, and no parent.
  for (const { family, siblings, top, stub, beside, spans } of siblingsLines) {
    const busAt = (r: number) =>
      (depths[r] as number) - SIBLING_BUS - (spans.get(r)?.lane ?? 0) * SIBLING_LANE;
    const bus = busAt(top);
    links.push({
      key: `siblings:${family.id}`,
      ...frame.line([
        [stub, bus - SIBLING_STUB],
        [stub, bus],
      ]),
    });
    for (const { id, b, r } of siblings) {
      const points: [number, number][] = [[stub, bus]];
      if (r !== top) points.push([beside, bus], [beside, busAt(r)]);
      points.push([b, busAt(r)], [b, depths[r] as number]);
      links.push({ key: `sibling:${family.id}:${id}`, ...frame.line(points) });
    }
  }

  return withBounds(boxes, links, BOX_HEIGHT);
}
