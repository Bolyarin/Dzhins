import { describe, expect, it } from "vitest";
import type { PersonBrief, WholeTree } from "../../api/families";
import { emptyName } from "../../api/people";
import { BOX_HEIGHT, BOX_WIDTH, type ChartLayout } from "./layout";
import { generations, layoutWhole } from "./whole";

function person(id: number, sex: PersonBrief["sex"] = "unknown"): PersonBrief {
  return {
    id,
    sex,
    name: { ...emptyName(), given: `П${id}` },
    birth: null,
    death: null,
    birthPlace: "",
    birthTime: null,
    birthRegistered: null,
    deceased: false,
    photo: null,
  };
}

/**
 * 1 + 2 → 3 and 4; 3 + 5 → 6; 5's parents 7 + 8; 4 + 9 (no children).
 * The tree is seen from 3.
 */
function sample(): WholeTree {
  return {
    people: [3, 1, 2, 4, 5, 6, 7, 8, 9].map((id) => person(id)),
    families: [
      { id: 1, partners: [1, 2], children: [3, 4] },
      { id: 2, partners: [3, 5], children: [6] },
      { id: 3, partners: [7, 8], children: [5] },
      { id: 4, partners: [4, 9], children: [] },
    ],
  };
}

const box = (layout: ChartLayout, id: number) => {
  const found = layout.boxes.find((b) => b.person.id === id);
  if (!found) throw new Error(`no box for ${id}`);
  return found;
};

/** No two boxes overlap. */
function expectNoOverlaps(layout: ChartLayout) {
  const rows = new Map<number, number[]>();
  for (const b of layout.boxes) rows.set(b.y, [...(rows.get(b.y) ?? []), b.x]);
  for (const xs of rows.values()) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      expect((xs[i] as number) - (xs[i - 1] as number)).toBeGreaterThanOrEqual(BOX_WIDTH);
    }
  }
}

describe("the whole tree", () => {
  it("gives everyone a generation from the person, the shorter path winning", () => {
    const levels = generations(sample());
    expect(Object.fromEntries(levels)).toEqual({
      3: 0,
      1: -1,
      2: -1,
      4: 0,
      5: 0,
      6: 1,
      7: -1,
      8: -1,
      9: 0,
    });
    // A cousin marriage reached two ways: the first (shorter) way decides.
    const odd: WholeTree = {
      people: [1, 2, 3].map((id) => person(id)),
      families: [
        { id: 1, partners: [1], children: [2] },
        { id: 2, partners: [2, 3], children: [] },
        { id: 3, partners: [1, 3], children: [] },
      ],
    };
    expect(generations(odd).get(3)).toBe(0);
  });

  it("puts generations in rows, partners side by side and children under their parents", () => {
    const layout = layoutWhole(sample());
    expect(layout.boxes).toHaveLength(9);
    expectNoOverlaps(layout);
    // Rows: parents above, children below.
    expect(box(layout, 1).y).toBe(box(layout, 7).y);
    expect(box(layout, 3).y).toBeGreaterThan(box(layout, 1).y);
    expect(box(layout, 6).y).toBeGreaterThan(box(layout, 3).y);
    // Partners next to each other.
    const gap = (a: number, b: number) => Math.abs(box(layout, a).x - box(layout, b).x);
    expect(gap(1, 2)).toBe(BOX_WIDTH + 32);
    expect(gap(3, 5)).toBe(BOX_WIDTH + 32);
    expect(gap(4, 9)).toBe(BOX_WIDTH + 32);
    // 6 stands under the middle of 3 and 5.
    const middle = (box(layout, 3).x + box(layout, 5).x) / 2;
    expect(box(layout, 6).x).toBeCloseTo(middle, 0);
    // The parents of 5 are on 5's side, the parents of 3 on 3's side.
    const leftOf = (a: number, b: number) => box(layout, a).x < box(layout, b).x;
    expect(leftOf(3, 5)).toBe(leftOf(1, 7));
    // A line for each couple and each child.
    expect(layout.links.filter((l) => l.key.startsWith("couple:"))).toHaveLength(4);
    expect(layout.links.filter((l) => l.key.startsWith("child:"))).toHaveLength(4);
    expect(layout.bounds.height).toBe(2 * (BOX_HEIGHT + 64) + BOX_HEIGHT);
  });

  it("puts a person with two partners between them", () => {
    const layout = layoutWhole({
      people: [1, 2, 3].map((id) => person(id)),
      families: [
        { id: 1, partners: [1, 2], children: [] },
        { id: 2, partners: [1, 3], children: [] },
      ],
    });
    const xs = [1, 2, 3].map((id) => box(layout, id).x);
    expect(xs[0]).toBeGreaterThan(Math.min(xs[1] as number, xs[2] as number));
    expect(xs[0]).toBeLessThan(Math.max(xs[1] as number, xs[2] as number));
  });

  /** The people of a row, from left to right. */
  const rowOf = (layout: ChartLayout, id: number) =>
    layout.boxes
      .filter((b) => b.y === box(layout, id).y)
      .sort((a, b) => a.x - b.x)
      .map((b) => b.person.id);

  it("keeps siblings with unknown parents together, by birth, under a line without a parent", () => {
    // 1, 2 and 3 are siblings; 2 + 4 → 5; 4's parents 6 + 7 and her brother 8.
    const layout = layoutWhole({
      people: [3, 2, 1, 4, 5, 6, 7, 8].map((id) => person(id)),
      families: [
        { id: 1, partners: [], children: [1, 2, 3] },
        { id: 2, partners: [2, 4], children: [5] },
        { id: 3, partners: [6, 7], children: [4, 8] },
      ],
    });
    expect(layout.boxes).toHaveLength(8);
    expectNoOverlaps(layout);
    const row = rowOf(layout, 1).filter((id) => id !== 8);
    expect(row.filter((id) => id !== 4)).toEqual([1, 2, 3]);
    expect([0, 4]).toContain(rowOf(layout, 1).indexOf(8));
    expect(Math.abs(box(layout, 2).x - box(layout, 4).x)).toBe(BOX_WIDTH + 32);
    expect(box(layout, 5).x).toBeCloseTo((box(layout, 2).x + box(layout, 4).x) / 2, 0);
    // The line starts at one place for all three, just above them; nobody is drawn there.
    const lines = layout.links.filter((l) => l.key.startsWith("sibling:1:"));
    expect(lines).toHaveLength(3);
    expect(new Set(lines.map((l) => /^M[^HV]+/.exec(l.path)?.[0])).size).toBe(1);
    for (const l of lines) {
      expect(l.area.y1).toBe(box(layout, 1).y);
      expect(l.area.y0).toBeLessThan(box(layout, 1).y);
      expect(l.area.y0).toBeGreaterThan(box(layout, 6).y + BOX_HEIGHT);
    }
    expect(layout.links.filter((l) => l.key === "siblings:1")).toHaveLength(1);
  });

  it("has room for the line of siblings in the oldest row", () => {
    // 1 has nobody else; 3 has a big family, which must not leave 1 behind.
    const layout = layoutWhole({
      people: [3, 1, 2, 4, 5, 6, 7, 8].map((id) => person(id)),
      families: [
        { id: 1, partners: [], children: [1, 2, 3] },
        { id: 2, partners: [3, 4], children: [5, 6, 7, 8] },
      ],
    });
    const top = Math.min(...layout.links.map((l) => l.area.y0));
    expect(top).toBeLessThan(box(layout, 1).y);
    expect(layout.bounds.y).toBe(top);
    expect(box(layout, 2).x - box(layout, 1).x).toBeCloseTo(BOX_WIDTH + 48);
  });

  it("puts a couple of two such families between the siblings of both", () => {
    const layout = layoutWhole({
      people: [1, 2, 3, 4, 5, 6].map((id) => person(id)),
      families: [
        { id: 1, partners: [], children: [1, 2, 3] },
        { id: 2, partners: [], children: [4, 5, 6] },
        { id: 3, partners: [5, 2], children: [] },
      ],
    });
    expect(rowOf(layout, 1)).toEqual([1, 3, 2, 5, 4, 6]);
  });

  type Part = { family: string; x0: number; x1: number; y0: number; y1: number };
  /** The straight parts of the lines whose key starts so. */
  const parts = (layout: ChartLayout, prefix: string): Part[] =>
    layout.links
      .filter((l) => l.key.startsWith(prefix))
      .flatMap((l) => {
        const found: Part[] = [];
        let [x, y] = [0, 0];
        for (const [, command, rest] of l.path.matchAll(/([MLHV])([^MLHV]*)/g)) {
          const values = (rest as string)
            .trim()
            .split(/[\s,]+/)
            .map(Number);
          const from = [x, y] as [number, number];
          if (command === "H") x = values[0] as number;
          else if (command === "V") y = values[0] as number;
          else [x, y] = values as [number, number];
          if (command === "M") continue;
          found.push({
            family: l.key.split(":")[1] as string,
            x0: Math.min(from[0], x),
            x1: Math.max(from[0], x),
            y0: Math.min(from[1], y),
            y1: Math.max(from[1], y),
          });
        }
        return found;
      });

  /** The lines of different families without partners do not merge, nor with those of couples. */
  function expectSeparateLines(layout: ChartLayout) {
    const siblings = parts(layout, "sibling:");
    const others = [...siblings, ...parts(layout, "child:")];
    const horizontal = (part: Part) => part.y0 === part.y1 && part.x1 > part.x0;
    expect(siblings.filter(horizontal).length).toBeGreaterThan(0);
    for (const a of siblings.filter(horizontal)) {
      for (const b of others.filter(horizontal)) {
        if (a.family === b.family || a.y0 !== b.y0) continue;
        expect(a.x1 < b.x0 || b.x1 < a.x0, `${a.family} and ${b.family} merge`).toBe(true);
      }
    }
    for (const stub of parts(layout, "siblings:")) {
      for (const b of others) {
        if (stub.family === b.family) continue;
        const touches = b.x0 <= stub.x1 && stub.x0 <= b.x1 && b.y0 <= stub.y1 && stub.y0 <= b.y1;
        expect(touches, `the stub of ${stub.family} is on a line of ${b.family}`).toBe(false);
      }
    }
  }

  const family = (id: number, partners: number[], children: number[] = []) => ({
    id,
    partners,
    children,
  });
  const range = (count: number) => Array.from({ length: count }, (_, i) => person(i + 1));

  it.each<[string, WholeTree]>([
    [
      "two brothers married to two sisters",
      {
        people: range(6),
        families: [
          family(1, [], [1, 2, 3]),
          family(2, [], [4, 5, 6]),
          family(3, [2, 5]),
          family(4, [3, 6]),
        ],
      },
    ],
    [
      "two families of two, married to each other",
      {
        people: range(4),
        families: [
          family(1, [], [1, 2]),
          family(2, [], [3, 4]),
          family(3, [1, 3]),
          family(4, [2, 4]),
        ],
      },
    ],
    [
      "three siblings married into three families",
      {
        people: range(9),
        families: [
          family(1, [], [1, 2, 3]),
          family(2, [], [4, 5]),
          family(3, [], [6, 7]),
          family(4, [], [8, 9]),
          family(5, [1, 4]),
          family(6, [2, 6]),
          family(7, [3, 8]),
        ],
      },
    ],
    [
      "overlapping families below couples with children",
      {
        // 1 + 3 and 2 + 4 as above; 3 and 4 have half siblings by known parents.
        people: range(12),
        families: [
          family(1, [], [1, 2]),
          family(2, [], [3, 4]),
          family(3, [1, 3], [5]),
          family(4, [2, 4], [6]),
          family(5, [7, 8], [3, 9]),
          family(6, [10, 11], [4, 12]),
        ],
      },
    ],
  ])("keeps the lines of overlapping families apart: %s", (_, data) => {
    const layout = layoutWhole(data);
    expect(layout.boxes).toHaveLength(data.people.length);
    expectNoOverlaps(layout);
    expectSeparateLines(layout);
    const row = layout.boxes.filter((b) => b.y === box(layout, 1).y);
    const heights = parts(layout, "sibling:").filter((p) => p.y0 === p.y1 && p.x1 > p.x0);
    expect(new Set(heights.map((p) => p.y0)).size).toBeGreaterThan(1);
    // All of them are above the boxes and below the row before.
    for (const { y0 } of heights) {
      expect(y0).toBeLessThan((row[0] as { y: number }).y);
      for (const b of layout.boxes) expect(y0 > b.y && y0 < b.y + b.height).toBe(false);
    }
  });

  it("keeps the lines apart when siblings are in different generations", () => {
    // 3 is the daughter of 1 + 4 and was married to both her uncles: 2, a brother of 1,
    // and 5, a brother of 4. Seen from her they are in her generation. 6 is her sister.
    const layout = layoutWhole({
      people: [3, 1, 2, 4, 5, 6].map((id) => person(id)),
      families: [
        family(1, [], [1, 2]),
        family(2, [], [4, 5]),
        family(3, [1, 4], [3, 6]),
        family(4, [2, 3]),
        family(5, [3, 5]),
      ],
    });
    expect(box(layout, 2).y).toBeGreaterThan(box(layout, 1).y);
    expect(box(layout, 5).y).toBeGreaterThan(box(layout, 4).y);
    expectNoOverlaps(layout);
    expectSeparateLines(layout);
    // The lines down are not on the line from the couple to its children, nor on each other.
    const down = [...parts(layout, "sibling:"), ...parts(layout, "child:")].filter(
      (p) => p.x0 === p.x1 && p.y1 > p.y0 && p.y1 - p.y0 > 40,
    );
    const xs = new Map(down.map((p) => [`${p.family}:${p.x0}`, p.x0]));
    expect(xs.size).toBeGreaterThanOrEqual(2);
    expect(new Set(xs.values()).size).toBe(xs.size);
  });

  it("lays out thousands of siblings with unknown parents quickly", () => {
    // Everyone's partner is one of three siblings with unknown parents; each couple has
    // three children.
    let next = 1;
    const people: PersonBrief[] = [];
    const families: WholeTree["families"] = [];
    const make = () => {
      const p = person(next++);
      people.push(p);
      return p.id;
    };
    let row = [make()];
    const siblings: number[][] = [];
    while (people.length < 10_000) {
      const children: number[] = [];
      for (const id of row) {
        const three = [make(), make(), make()];
        siblings.push(three);
        const own = [make(), make(), make()];
        children.push(...own);
        families.push({ id: families.length + 1, partners: [], children: three });
        families.push({
          id: families.length + 1,
          partners: [id, three[1] as number],
          children: own,
        });
      }
      row = children;
    }
    const started = performance.now();
    const layout = layoutWhole({ people, families });
    expect(performance.now() - started).toBeLessThan(3000);
    expect(layout.boxes).toHaveLength(people.length);
    expectNoOverlaps(layout);
    // No strangers between siblings: at most the partner of one of them.
    const place = new Map<number, number>();
    [...layout.boxes]
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .forEach((b, index) => place.set(b.person.id, index));
    for (const three of siblings) {
      const places = three.map((id) => place.get(id) as number);
      expect(places).toEqual([...places].sort((a, b) => a - b));
      expect((places[2] as number) - (places[0] as number)).toBeLessThanOrEqual(3);
    }
  });

  it("lays out thousands of people quickly and without overlaps", () => {
    // Eight generations: every child marries someone from outside and has three children;
    // the last ones are not married.
    let next = 1;
    const people: PersonBrief[] = [];
    const families: WholeTree["families"] = [];
    const make = () => {
      const p = person(next++);
      people.push(p);
      return p.id;
    };
    let couples = [[make(), make()]];
    for (let generation = 0; generation < 8; generation++) {
      const nextCouples: number[][] = [];
      for (const partners of couples) {
        const children = [make(), make(), make()];
        families.push({ id: families.length + 1, partners, children });
        for (const child of children) nextCouples.push(generation < 7 ? [child, make()] : [child]);
      }
      couples = nextCouples;
    }
    expect(people.length).toBeGreaterThan(10_000);
    const started = performance.now();
    const layout = layoutWhole({ people, families });
    const took = performance.now() - started;
    expect(layout.boxes).toHaveLength(people.length);
    expectNoOverlaps(layout);
    expect(took).toBeLessThan(3000);
  });
});
