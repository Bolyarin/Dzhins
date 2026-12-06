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
