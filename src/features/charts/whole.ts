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
/** How many couples before it in a row a couple looks at to choose its place. */
const BUS_NEIGHBOURS = 4;
/** Above siblings with unknown parents: their line, closer than the lines of the couples, and its stub. */
const SIBLING_BUS = 12;
const SIBLING_STUB = 6;
/** Between the lines of such families that overlap in a row; more than a stub. */
const SIBLING_LANE = 10;
/** The least space between a stub and the lines of others that come down to the row. */
const STUB_CLEAR = 12;
/** Under a row: the lines that go around boxes, the first one and the step to the next. */
const DETOUR = 10;
const DETOUR_LANE = 8;
/** Moves the line above the children of a detour off the lines of the couples (BUS_STAGGER). */
const DETOUR_BUS = 5;
/** The least space between a box, or another such line, and a line that goes through a row. */
const PASS_CLEAR = 8;
/** Rounds of ordering the rows and of moving the groups under their parents. */
const ORDER_SWEEPS = 4;
const PLACE_SWEEPS = 4;
/** Before so many of the last ones, groups turn around towards the parents of their members. */
const TURN_ROUNDS = 2;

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
  /** Where the line goes through the rows to siblings in later rows, from the top row on. */
  passes: number[];
  /** The way down to the last row. */
  turns: Turn[];
  /** The horizontal part in each row. */
  spans: Map<number, Span>;
}

/** On the way of a line: along the lane under a row, to a place where it goes on. */
interface Turn {
  row: number;
  to: number;
  span: Span;
}

/** Finds the ways of lines through the rows, between the groups and never through a box. */
class Ways {
  /** The lines under each row. */
  readonly under: Span[][];
  /** The places taken in the space before each group (and after the last one) of a row. */
  private readonly taken: Map<number, number[]>[];

  constructor(
    private readonly rows: Group[][],
    private readonly groupWidth: (group: Group) => number,
  ) {
    this.under = rows.map(() => []);
    this.taken = rows.map(() => new Map());
  }

  /** The index of the first group of the row that starts after the place. */
  private after(r: number, b: number): number {
    const row = this.rows[r] as Group[];
    let [low, high] = [0, row.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((row[middle] as Group).b - PASS_CLEAR < b) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /** Keeps a place in a row for a line. */
  take(r: number, b: number) {
    const taken = this.taken[r] as Map<number, number[]>;
    const space = this.after(r, b);
    const list = taken.get(space);
    if (list) list.push(b);
    else taken.set(space, [b]);
  }

  /** A free place through the row: the closest to `wanted`, on the side of `towards`. */
  through(r: number, wanted: number, towards: number): number {
    const row = this.rows[r] as Group[];
    const from = (space: number) => {
      const group = row[space - 1];
      return group ? group.b + this.groupWidth(group) + PASS_CLEAR : -Infinity;
    };
    const to = (space: number) => {
      const group = row[space];
      return group ? group.b - PASS_CLEAR : Infinity;
    };
    let space = this.after(r, wanted);
    if (wanted < from(space)) {
      const cost = (b: number) => Math.abs(b - wanted) + Math.abs(b - towards);
      if (cost(to(space - 1)) < cost(from(space))) space--;
    }
    const [low, high] = [from(space), to(space)];
    const start = Math.min(Math.max(wanted, low), high);
    const taken = (this.taken[r] as Map<number, number[]>).get(space) ?? [];
    let place = start;
    for (let step = 0; step <= 2 * taken.length + 2; step++) {
      const b = start + (step % 2 === 1 ? 1 : -1) * Math.ceil(step / 2) * PASS_CLEAR;
      if (b < low || b > high) continue;
      if (taken.some((other) => Math.abs(other - b) < PASS_CLEAR)) continue;
      place = b;
      break;
    }
    this.take(r, place);
    return place;
  }

  /** A line along the lane under a row. */
  along(row: number, from: number, to: number): Turn {
    const span = { from: Math.min(from, to), to: Math.max(from, to), lane: 0 };
    (this.under[row] as Span[]).push(span);
    return { row, to, span };
  }

  /** From under the row `r` (or a couple in it) down to the space above the row `last`. */
  down(r: number, b: number, last: number, towards: number): Turn[] {
    const turns: Turn[] = [];
    let at = b;
    for (let row = r + 1; row < last; row++) {
      const next = this.through(row, at, towards);
      if (next !== at) turns.push(this.along(row - 1, at, next));
      at = next;
    }
    return turns;
  }

  /** From under the row `r` up to the space above the row `last`, close to `towards`. */
  up(r: number, b: number, last: number, towards: number): Turn[] {
    const turns: Turn[] = [];
    let at = b;
    for (let row = r; row >= last; row--) {
      const next = row === last ? this.through(row, towards, at) : this.through(row, at, towards);
      if (next !== at) turns.push(this.along(row, at, next));
      at = next;
    }
    return turns;
  }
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

/** The lanes of all the lines of a row. */
function setRowLanes(spans: Span[]) {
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

/**
 * The lines of the families without partners (spec 6.13). Lines that overlap in a row are
 * in different lanes, and no stub is at a line that comes down to someone else.
 */
function siblingLines(
  families: WholeTree["families"],
  spots: Map<number, Spot>,
  boxBreadth: number,
  groupWidth: (group: Group) => number,
  ways: Ways,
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
    const passes: number[] = [];
    const turns: Turn[] = [];
    if (lowest > top) {
      // After the whole group, because the line of a couple to its children is inside it.
      const before = besideGroup.get(last.group) ?? 0;
      besideGroup.set(last.group, before + 1);
      let b = last.group.b + groupWidth(last.group) + Math.min(12 + before * 8, GROUP_GAP - 8);
      ways.take(top, b);
      passes.push(b);
      drop(top, b, family);
      for (let r = top + 1; r <= lowest; r++) {
        drop(r, b, family);
        if (r === lowest) break;
        const next = ways.through(r, b, b);
        if (next !== b) turns.push(ways.along(r - 1, b, next));
        b = next;
        passes.push(b);
        drop(r, b, family);
      }
    }
    lines.push({ family, siblings, top, stub: 0, passes, turns, spans: new Map() });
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
      // Where the line comes down to the row, or goes on from the top row.
      const pass = line.passes[Math.max(0, r - line.top - 1)];
      if (pass !== undefined) places.push(pass);
      const span = { from: Math.min(...places), to: Math.max(...places), lane: 0 };
      line.spans.set(r, span);
      const list = spansAt.get(r);
      if (list) list.push(span);
      else spansAt.set(r, [span]);
    }
  }
  for (const spans of spansAt.values()) setRowLanes(spans);
  return lines;
}

/** Where the lines from the parents to the children start. */
interface Home {
  family: WholeTree["families"][number];
  b: number;
  r: number;
  /** Partners side by side, one parent, or partners joined by a line under the boxes. */
  kind: "beside" | "lone" | "under";
  /** The line under the boxes, from the partner in the row `r`; it ends at the other one. */
  line?: { start: number; r: number; turns: Turn[] };
}

/** The lines from the parents to their children in one row. */
interface Branch {
  home: Home;
  r: number;
  children: { id: number; b: number }[];
  turns: Turn[];
  /** Where the line above the children is, from the middle of the gap. */
  offset: number;
}

/** The line from a couple down to the next row, and along above its children. */
interface Bus {
  start: number;
  from: number;
  to: number;
  children: number[];
  offset: number;
}

/** How bad it is to draw two such lines so: they cross, or (worse) they merge. */
function conflict(a: Bus, b: Bus): number {
  if (a.to < b.from || b.to < a.from) return 0;
  if (a.offset === b.offset) return 100;
  const [upper, lower] = a.offset < b.offset ? [a, b] : [b, a];
  const inside = (place: number, bus: Bus) => place > bus.from && place < bus.to;
  return (
    (inside(lower.start, upper) ? 1 : 0) +
    upper.children.filter((child) => inside(child, lower)).length
  );
}

/**
 * Lays out the whole tree (spec 6.13): rows by generation, partners side by side, the
 * rows ordered and the groups moved so that children stand under their parents. Siblings
 * with unknown parents stay together under a line of their own. No line goes through a box.
 * The oldest generation is on the chosen side.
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
  // Someone who married into the family stands on the side of their own parents, when the
  // lines to the partners cross otherwise or the parents are not in the row before.
  const unknownParents = new Set([...siblingsAt.values()].flat(2));
  const turnAround = (group: Group, level: number): boolean => {
    const { members } = group;
    // The order of a couple of two families with unknown parents is set by the families.
    if (members.length < 2 || members.filter((id) => unknownParents.has(id)).length > 1)
      return false;
    let withParents = 0;
    let elsewhere = false;
    /** Where the parents of the members are, when they are in the row before. */
    const above: number[] = [];
    /** How much further from their people the members are now than turned around. */
    let gain = 0;
    const placeOf = (ids: number[]) =>
      average(
        ids.map((id) => centre.get(id)).filter((value): value is number => value !== undefined),
      );
    const compare = (ids: number[], offset: number, weight: number) => {
      const target = placeOf(ids);
      if (target === null) return;
      const [now, turned] = [group.b + offset, group.b + groupWidth(group) - offset];
      gain += weight * (Math.abs(now - target) - Math.abs(turned - target));
    };
    members.forEach((id, index) => {
      const parents = (parentsOf.get(id) ?? []).filter((other) => !members.includes(other));
      if (parents.length > 0) {
        withParents++;
        // A line that comes around the boxes counts more: it is the closest to them, so it
        // would cross the line to the partner.
        const around = parents.some((other) => generation.get(other) !== level - 1);
        if (around) elsewhere = true;
        else {
          const place = placeOf(parents);
          if (place !== null) above.push(place);
        }
        compare(parents, memberOffset(index) + boxBreadth / 2, around ? 2 : 1);
      }
      // The children of a person with several partners keep their sides too.
      const next = members[index + 1];
      if (next === undefined || members.length === 2) return;
      const own = childrenOf.get(next) ?? [];
      compare(
        (childrenOf.get(id) ?? []).filter((child) => own.includes(child)),
        memberOffset(index + 1) - PARTNER_GAP / 2,
        1,
      );
    });
    if (withParents < 2 && !elsewhere) return false;
    // The lines of two partners cross when their parents stand in the opposite order, also
    // when both are on the same side of the couple; then the distances say nothing.
    const [first, second] = above;
    const crossed =
      members.length === 2 && first !== undefined && second !== undefined
        ? first - second > 1
        : gain > 1;
    if (!crossed) return false;
    members.reverse();
    return true;
  };
  for (let sweep = 0; sweep < PLACE_SWEEPS; sweep++) {
    // The last sweeps move the others to the groups that turned.
    if (sweep >= PLACE_SWEEPS - TURN_ROUNDS) {
      rows.forEach((row, r) => {
        const turned = row.filter((group) => turnAround(group, levels[r] as number));
        note(turned);
      });
    }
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
  const ways = new Ways(rows, groupWidth);
  const siblingsLines = siblingLines(data.families, spots, boxBreadth, groupWidth, ways);

  // Where the lines to the children start: the middle of the couple's line, or the edge of
  // a lone parent. Partners with someone between them, or in different rows, are joined
  // by a line under the boxes.
  const homes: Home[] = [];
  const joinedUnder = new Map<number, number>();
  for (const family of data.families) {
    const [first, second] = family.partners
      .map((id) => ({ id, spot: spots.get(id) }))
      .filter((p): p is { id: number; spot: Spot } => p.spot !== undefined)
      .sort((p, q) => p.spot.r - q.spot.r || p.spot.b - q.spot.b);
    if (!first) continue;
    const { b, r } = first.spot;
    if (!second) {
      homes.push({ family, b: b + boxBreadth / 2, r, kind: "lone" });
      continue;
    }
    const members = first.spot.group.members;
    const apart = Math.abs(members.indexOf(first.id) - members.indexOf(second.id));
    if (first.spot.group === second.spot.group && apart === 1) {
      homes.push({ family, b: b + boxBreadth + PARTNER_GAP / 2, r, kind: "beside" });
      continue;
    }
    // Each such line of a person leaves the box at another place.
    const edge = (id: number, spot: Spot, other: Spot) => {
      const count = joinedUnder.get(id) ?? 0;
      joinedUnder.set(id, count + 1);
      const side = other.b < spot.b ? -1 : 1;
      return spot.b + boxBreadth / 2 + side * 8 * (1 + (count % 4));
    };
    const start = edge(first.id, first.spot, second.spot);
    const end = edge(second.id, second.spot, first.spot);
    const last = second.spot.r;
    const turns = ways.down(r, start, last + 1, end);
    const from = turns.at(-1)?.to ?? start;
    const join = ways.along(last, from, end);
    // Not the very middle: it is the middle of a box when one person is between them.
    homes.push({
      family,
      b: (from + end) / 2 + Math.min(10, Math.abs(end - from) / 2),
      r: last,
      kind: "under",
      line: { start, r, turns: [...turns, join] },
    });
  }
  // Couples next to each other in a row get their lines to the children at slightly
  // different places in the gap, so that the lines of two couples do not merge and cross
  // as little as possible.
  const lone = (home: Home) => (home.kind === "lone" ? 1 : 0);
  const inOrder = [...homes].sort((p, q) => p.r - q.r || lone(p) - lone(q) || p.b - q.b);
  let previous: Home | undefined;
  let inRow = 0;
  let buses: Bus[] = [];
  const branches: Branch[] = [];
  for (const home of inOrder) {
    if (previous && previous.r === home.r && lone(previous) === lone(home)) inRow++;
    else [inRow, buses] = [0, []];
    previous = home;
    const byRow = new Map<number, { id: number; b: number }[]>();
    for (const id of home.family.children) {
      const spot = spots.get(id);
      if (!spot) continue;
      const child = { id, b: spot.b + boxBreadth / 2 };
      const list = byRow.get(spot.r);
      if (list) list.push(child);
      else byRow.set(spot.r, [child]);
    }
    let stagger = BUS_STAGGER[inRow % BUS_STAGGER.length] as number;
    const below = byRow.get(home.r + 1)?.map(({ b }) => b);
    if (below) {
      const from = Math.min(home.b, ...below);
      const to = Math.max(home.b, ...below);
      const near = buses.slice(-BUS_NEIGHBOURS);
      let least = Infinity;
      BUS_STAGGER.forEach((_, step) => {
        const offset = BUS_STAGGER[(inRow + step) % BUS_STAGGER.length] as number;
        const bus = { start: home.b, from, to, children: below, offset };
        const cost = near.reduce((sum, other) => sum + conflict(other, bus), 0);
        if (cost >= least) return;
        [least, stagger] = [cost, offset];
      });
      buses.push({ start: home.b, from, to, children: below, offset: stagger });
    }
    for (const [r, children] of byRow) {
      const target = average(children.map(({ b }) => b)) as number;
      // The line of partners side by side can go up between them.
      const turns =
        r > home.r
          ? ways.down(home.r, home.b, r, target)
          : ways.up(home.kind === "beside" ? home.r - 1 : home.r, home.b, r, target);
      const offset = r === home.r + 1 ? stagger : stagger + DETOUR_BUS;
      branches.push({ home, r, children, turns, offset });
    }
  }
  ways.under.forEach(setRowLanes);

  // More room above a row where such lines overlap, so that they stay under those of the couples.
  const extra = rows.map(() => 0);
  for (const { spans } of siblingsLines) {
    for (const [r, { lane }] of spans) {
      extra[r] = Math.max(extra[r] as number, lane * SIBLING_LANE);
    }
  }
  // And more under a row where the lines around boxes overlap.
  const under = ways.under.map(
    (spans) => spans.reduce((lane, span) => Math.max(lane, span.lane), 0) * DETOUR_LANE,
  );
  const depths: number[] = [];
  rows.forEach((_, r) => {
    const before = r === 0 ? 0 : (depths[r - 1] as number) + boxDepth + (under[r - 1] as number);
    depths.push(r === 0 ? 0 : before + ROW_GAP + (extra[r] as number));
  });
  const laneOf = ({ row, span }: Turn) =>
    (depths[row] as number) + boxDepth + DETOUR + span.lane * DETOUR_LANE;
  /** The corners of a way that starts at a place along the rows. */
  const corners = (start: number, turns: Turn[]) => {
    let b = start;
    return turns.flatMap((turn): [number, number][] => {
      const from = b;
      b = turn.to;
      return [
        [from, laneOf(turn)],
        [b, laneOf(turn)],
      ];
    });
  };

  const boxes: PlacedBox[] = [];
  rows.forEach((row, r) => {
    const d = depths[r] as number;
    for (const group of row) {
      group.members.forEach((id, index) => {
        const person = byId.get(id);
        if (!person) return;
        const b = group.b + memberOffset(index);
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
  for (const { family, b, r, kind, line } of homes) {
    const middle = (depths[r] as number) + boxDepth / 2;
    if (kind === "beside") {
      // The line of the couple, between the facing sides of the two boxes.
      const points: [number, number][] = [
        [b - PARTNER_GAP / 2, middle],
        [b + PARTNER_GAP / 2, middle],
      ];
      links.push({ key: `couple:${family.id}`, ...frame.line(points) });
    } else if (line) {
      const last = line.turns.at(-1) as Turn;
      const points: [number, number][] = [
        [line.start, (depths[line.r] as number) + boxDepth],
        ...corners(line.start, line.turns),
        [last.to, (depths[r] as number) + boxDepth],
      ];
      links.push({ key: `couple:${family.id}`, ...frame.line(points) });
    }
  }
  for (const { home, r, children, turns, offset } of branches) {
    const edge = (depths[home.r] as number) + boxDepth;
    const join = home.line?.turns.at(-1);
    const start = home.kind === "beside" ? edge - boxDepth / 2 : join ? laneOf(join) : edge;
    const way: [number, number][] = [[home.b, start], ...corners(home.b, turns)];
    const end = turns.at(-1)?.to ?? home.b;
    const top = depths[r] as number;
    const bus = top - (extra[r] as number) - ROW_GAP / 2 + offset;
    for (const { id, b } of children) {
      links.push({
        key: `child:${home.family.id}:${id}`,
        ...frame.line([...way, [end, bus], [b, bus], [b, top]]),
      });
    }
  }

  // Siblings with unknown parents: a line above them with a short stub, and no parent.
  for (const { family, siblings, top, stub, passes, turns, spans } of siblingsLines) {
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
      if (r !== top) {
        const start = passes[0] as number;
        const way = turns.filter((turn) => turn.row < r - 1);
        points.push([start, bus], ...corners(start, way));
        points.push([passes[r - top - 1] as number, busAt(r)]);
      }
      points.push([b, busAt(r)], [b, depths[r] as number]);
      links.push({ key: `sibling:${family.id}:${id}`, ...frame.line(points) });
    }
  }

  return withBounds(boxes, links, BOX_HEIGHT);
}
