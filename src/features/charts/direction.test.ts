import { describe, expect, it } from "vitest";
import type { AncestorNode, DescendantNode, PersonBrief, WholeTree } from "../../api/families";
import { emptyName } from "../../api/people";
import i18n from "../../i18n";
import { DEFAULT_BOX_SETTINGS } from "../family/boxSettings";
import { boxContent } from "./boxContent";
import { nearestCopy } from "./copies";
import {
  BOX_HEIGHT,
  BOX_WIDTH,
  layoutChart,
  layoutHourglass,
  youngestSide,
  type Area,
  type ChartLayout,
  type PlacedBox,
  type Side,
} from "./layout";
import { layoutWhole } from "./whole";

const person = (id: number): PersonBrief => ({
  id,
  sex: "unknown",
  name: { ...emptyName(), given: `П${id}` },
  birth: null,
  death: null,
  birthPlace: "",
  birthTime: null,
  birthRegistered: null,
  deceased: false,
  photo: null,
});

const ancestor = (id: number, ...parents: AncestorNode[]): AncestorNode => ({
  person: person(id),
  parents,
  hasMore: parents.length === 0,
});

const descendant = (id: number, ...children: DescendantNode[]): DescendantNode => ({
  person: person(id),
  partners: children.length > 0 ? [person(id + 100)] : [],
  children,
  hasMore: children.length === 0,
});

/** The corners of a line, from its SVG path. */
function points(path: string): [x: number, y: number][] {
  let [x, y] = [0, 0];
  return [...path.matchAll(/([MLHV])([^MLHV]+)/g)].map(([, command, numbers]) => {
    const [first = NaN, second = NaN] = (numbers ?? "").split(",").map(Number);
    if (command === "H") x = first;
    else if (command === "V") y = first;
    else [x, y] = [first, second];
    return [x, y];
  });
}

const round = (value: number) => Math.round(value * 1000) / 1000;
const placed = (layout: ChartLayout) =>
  layout.boxes.map((b) => `${b.person.id}: ${round(b.x)},${round(b.y)} ${b.height} ${b.moreAt}`);
const lines = (layout: ChartLayout) =>
  layout.links.map((link) =>
    points(link.path)
      .map((point) => point.map(round).join(","))
      .join(" "),
  );

describe("the default directions", () => {
  // Written down from the layouts before they had a direction.
  it("keep the ancestors where they were", () => {
    const layout = layoutChart(
      "ancestors",
      ancestor(1, ancestor(2, ancestor(4), ancestor(5)), ancestor(3, ancestor(6))),
    );
    expect(placed(layout)).toEqual([
      "1: 0,-36 72 right",
      "2: 284,-110.8 72 right",
      "3: 284,38.8 72 right",
      "4: 568,-154.8 72 right",
      "5: 568,-66.8 72 right",
      "6: 568,38.8 72 right",
    ]);
    expect(lines(layout)).toEqual([
      "220,0 252,0 252,-74.8 284,-74.8",
      "220,0 252,0 252,74.8 284,74.8",
      "504,-74.8 536,-74.8 536,-118.8 568,-118.8",
      "504,-74.8 536,-74.8 536,-30.8 568,-30.8",
      "504,74.8 536,74.8 536,74.8 568,74.8",
    ]);
  });

  it("keep the descendants where they were", () => {
    const layout = layoutChart(
      "descendants",
      descendant(1, descendant(2, descendant(4), descendant(5)), descendant(3, descendant(6))),
    );
    expect(placed(layout)).toEqual([
      "1: -110,0 88 bottom",
      "2: -317.4,152 88 bottom",
      "3: 97.4,152 88 bottom",
      "4: -439.4,304 88 bottom",
      "5: -195.4,304 88 bottom",
      "6: 97.4,304 88 bottom",
    ]);
    expect(lines(layout)).toEqual([
      "0,88 0,120 -207.4,120 -207.4,152",
      "0,88 0,120 207.4,120 207.4,152",
      "-207.4,240 -207.4,272 -329.4,272 -329.4,304",
      "-207.4,240 -207.4,272 -85.4,272 -85.4,304",
      "207.4,240 207.4,272 207.4,272 207.4,304",
    ]);
  });

  it("keep the hourglass where it was", () => {
    const layout = layoutHourglass(
      ancestor(1, ancestor(2, ancestor(4), ancestor(5)), ancestor(3)),
      descendant(1, descendant(6, descendant(8)), descendant(7)),
    );
    expect(placed(layout)).toEqual([
      "1: -110,0 88 bottom",
      "6: -232,152 88 bottom",
      "7: 12,152 88 bottom",
      "8: -232,304 88 bottom",
      "2: -232,-136 72 top",
      "3: 12,-136 72 top",
      "4: -354,-272 72 top",
      "5: -110,-272 72 top",
    ]);
    expect(lines(layout)).toEqual([
      "0,88 0,120 -122,120 -122,152",
      "0,88 0,120 122,120 122,152",
      "-122,240 -122,272 -122,272 -122,304",
      "0,0 0,-32 -122,-32 -122,-64",
      "0,0 0,-32 122,-32 122,-64",
      "-122,-136 -122,-168 -244,-168 -244,-200",
      "-122,-136 -122,-168 0,-168 0,-200",
    ]);
  });

  it("keep the whole tree where it was", () => {
    const tree: WholeTree = {
      people: [3, 1, 2, 4, 5, 6, 7, 8, 9, 10].map(person),
      families: [
        { id: 1, partners: [1, 2], children: [3, 4] },
        { id: 2, partners: [3, 5], children: [6] },
        { id: 3, partners: [7, 8], children: [5] },
        { id: 4, partners: [4], children: [9] },
        // 10 is a generation above 6: the line of the couple goes around the boxes.
        { id: 5, partners: [6, 10], children: [] },
        { id: 6, partners: [1, 10], children: [] },
      ],
    };
    const layout = layoutWhole(tree);
    expect(placed(layout)).toEqual([
      "10: -370,0 72 bottom",
      "1: -118,0 72 bottom",
      "2: 134,0 72 bottom",
      "7: 402,0 72 bottom",
      "8: 654,0 72 bottom",
      "4: -122,136 72 bottom",
      "3: 146,136 72 bottom",
      "5: 398,136 72 bottom",
      "9: -122,272 72 bottom",
      "6: 272,272 72 bottom",
    ]);
    expect(lines(layout)).toEqual([
      "102,36 134,36",
      "366,172 398,172",
      "622,36 654,36",
      "-252,72 -252,354 374,354 374,344",
      "-150,36 -118,36",
      "118,36 118,94 256,94 256,136",
      "118,36 118,94 -12,94 -12,136",
      "638,36 638,114 508,114 508,136",
      "382,172 382,240 382,240 382,272",
      "-12,208 -12,240 -12,240 -12,272",
    ]);
  });
});

const SIDES: Side[] = ["top", "bottom", "left", "right"];

const ancestors = ancestor(
  1,
  ancestor(2, ancestor(4, ancestor(9), ancestor(10)), ancestor(5)),
  // 9 is an ancestor by the mother too: drawn twice.
  ancestor(3, ancestor(9), ancestor(6)),
);
const descendants = descendant(
  1,
  descendant(20, descendant(23), descendant(24), descendant(25)),
  descendant(21),
  descendant(22, descendant(26, descendant(27))),
);
const TREES: Record<"ancestors" | "descendants" | "hourglass", (oldest: Side) => ChartLayout> = {
  ancestors: (oldest) => layoutChart("ancestors", ancestors, oldest),
  descendants: (oldest) => layoutChart("descendants", descendants, oldest),
  hourglass: (oldest) => layoutHourglass(ancestors, descendants, oldest),
};

const wholeTree: WholeTree = {
  people: [3, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(person),
  families: [
    { id: 1, partners: [1, 2], children: [3, 4, 11] },
    { id: 2, partners: [3, 5], children: [6, 12] },
    { id: 3, partners: [7, 8], children: [5] },
    { id: 4, partners: [4], children: [9] },
    // Partners in different generations.
    { id: 5, partners: [6, 10], children: [] },
    { id: 6, partners: [1, 10], children: [] },
  ],
};

const rectangle = (box: PlacedBox): Area => ({
  x0: box.x,
  y0: box.y,
  x1: box.x + BOX_WIDTH,
  y1: box.y + box.height,
});

/** The middle of a side of a box. */
function edge(box: PlacedBox, side: Side): [number, number] {
  const { x0, y0, x1, y1 } = rectangle(box);
  if (side === "top" || side === "bottom") return [(x0 + x1) / 2, side === "top" ? y0 : y1];
  return [side === "left" ? x0 : x1, (y0 + y1) / 2];
}

/** Whether a box is wholly on a side of another. */
function isBeyond(box: PlacedBox, other: PlacedBox, side: Side): boolean {
  const [a, b] = [rectangle(box), rectangle(other)];
  if (side === "top") return a.y1 < b.y0;
  if (side === "bottom") return a.y0 > b.y1;
  return side === "left" ? a.x1 < b.x0 : a.x0 > b.x1;
}

const crosses = (a: Area, b: Area) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

function expectNoOverlaps(layout: ChartLayout) {
  const pairs = layout.boxes.flatMap((a, index) =>
    layout.boxes
      .slice(index + 1)
      .filter((b) => crosses(rectangle(a), rectangle(b)))
      .map((b) => `${a.key} and ${b.key}`),
  );
  expect(pairs).toEqual([]);
}

function expectPoint(actual: [number, number] | undefined, wanted: [number, number]) {
  expect(actual?.[0]).toBeCloseTo(wanted[0]);
  expect(actual?.[1]).toBeCloseTo(wanted[1]);
}

/** The place along the generation. */
const along = (box: PlacedBox, oldest: Side) =>
  oldest === "top" || oldest === "bottom" ? box.x : box.y;

const byId = (layout: ChartLayout, id: number): PlacedBox => {
  const found = layout.boxes.find((box) => box.person.id === id);
  if (!found) throw new Error(`no box for ${id}`);
  return found;
};

describe.each(["ancestors", "descendants", "hourglass"] as const)("the chart %s", (kind) => {
  describe.each(SIDES)("with the oldest at the %s", (oldest) => {
    const layout = TREES[kind](oldest);
    const centre = byId(layout, 1);
    const isOlder = (box: PlacedBox) => box.person.id !== 1 && box.person.id < 20;

    it("has everyone, without overlaps", () => {
      const count = { ancestors: 9, descendants: 9, hourglass: 17 }[kind];
      expect(layout.boxes).toHaveLength(count);
      expect(layout.links).toHaveLength(count - 1);
      expect(new Set(layout.boxes.map((box) => box.key)).size).toBe(count);
      expect(centre.x === 0 || centre.y === 0).toBe(true);
      expectNoOverlaps(layout);
    });

    it("joins each parent, on the side of the oldest, with the child", () => {
      for (const link of layout.links) {
        // The person's box in the older half of the hourglass is the one of the younger half.
        const [near, far] = link.key.split(">").map((key) => {
          const found = layout.boxes.find((box) => box.key === key);
          return found ?? (key === "^1:0" ? centre : undefined);
        });
        if (!near || !far) throw new Error(`no boxes for ${link.key}`);
        const older = isOlder(far);
        const [parent, child] = older ? [far, near] : [near, far];
        expect(isBeyond(parent, child, oldest)).toBe(true);
        const line = points(link.path);
        expectPoint(line[0], edge(near, older ? oldest : youngestSide(oldest)));
        expectPoint(line.at(-1), edge(far, older ? youngestSide(oldest) : oldest));
        // It does not go through a box.
        for (let i = 1; i < line.length; i++) {
          const [a, b] = [line[i - 1], line[i]] as [[number, number], [number, number]];
          const part = {
            x0: Math.min(a[0], b[0]),
            y0: Math.min(a[1], b[1]),
            x1: Math.max(a[0], b[0]),
            y1: Math.max(a[1], b[1]),
          };
          expect(layout.boxes.filter((box) => crosses(part, rectangle(box)))).toEqual([]);
        }
      }
    });

    it('has the "more" marks away from the person in the centre', () => {
      const more = layout.boxes.filter((box) => box.hasMore);
      expect(more.length).toBeGreaterThan(3);
      for (const box of more) {
        const side = isOlder(box) ? oldest : youngestSide(oldest);
        expect(box.moreAt).toBe(side);
        expect(isBeyond(box, centre, side)).toBe(true);
        const mark = boxContent(box, [], DEFAULT_BOX_SETTINGS, "givenSurname", i18n.t).more;
        expectPoint([box.x + mark.x, box.y + mark.y], edge(box, side));
      }
    });

    it("keeps the father before the mother and finds a person", () => {
      if (kind !== "descendants") {
        expect(along(byId(layout, 2), oldest)).toBeLessThan(along(byId(layout, 3), oldest));
      }
      const id = kind === "descendants" ? 26 : 9;
      const copies = layout.boxes.filter((box) => box.person.id === id);
      expect(copies).toHaveLength(id === 9 ? 2 : 1);
      const middles = copies.map(({ x, y, height }) => ({
        x: x + BOX_WIDTH / 2,
        y: y + height / 2,
      }));
      expect(middles).toContainEqual(nearestCopy(layout, id, 1));
    });
  });
});

describe("the whole tree", () => {
  describe.each(SIDES)("with the oldest at the %s", (oldest) => {
    const layout = layoutWhole(wholeTree, oldest);
    const lineOf = (key: string) => {
      const link = layout.links.find((item) => item.key === key);
      if (!link) throw new Error(`no line ${key}`);
      return points(link.path);
    };

    it("has everyone, without overlaps", () => {
      expect(layout.boxes).toHaveLength(wholeTree.people.length);
      expectNoOverlaps(layout);
    });

    it("joins the couples and their children, the parents on the side of the oldest", () => {
      const rows = oldest === "top" || oldest === "bottom";
      for (const family of wholeTree.families) {
        const partners = family.partners
          .map((id) => byId(layout, id))
          .sort((a, b) => along(a, oldest) - along(b, oldest));
        const [first, second] = partners as [PlacedBox, PlacedBox | undefined];
        let start = edge(first, youngestSide(oldest));
        if (second) {
          const from = edge(first, rows ? "right" : "bottom");
          const to = edge(second, rows ? "left" : "top");
          const line = lineOf(`couple:${family.id}`);
          if (isBeyond(first, second, oldest) || isBeyond(second, first, oldest)) {
            // In different generations: joined around the boxes, on the side of the youngest.
            const upper = isBeyond(first, second, oldest) ? first : second;
            const ends = [upper, upper === first ? second : first];
            const across = rows ? 1 : 0;
            ends.forEach((box, index) => {
              const end = line.at(index === 0 ? 0 : -1) as [number, number];
              const middle = edge(box, youngestSide(oldest));
              expect(end[across]).toBeCloseTo(middle[across]);
              expect(Math.abs(end[1 - across]! - middle[1 - across]!)).toBeLessThan(BOX_HEIGHT / 2);
            });
            expect(family.children).toEqual([]);
            continue;
          }
          expectPoint(line[0], from);
          expectPoint(line.at(-1), to);
          start = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
        }
        for (const id of family.children) {
          const child = byId(layout, id);
          for (const parent of partners) expect(isBeyond(parent, child, oldest)).toBe(true);
          const line = lineOf(`child:${family.id}:${id}`);
          expectPoint(line[0], start);
          expectPoint(line.at(-1), edge(child, oldest));
        }
      }
    });

    it("joins siblings with unknown parents on the side of the oldest", () => {
      const siblings = layoutWhole(
        {
          people: [1, 2, 3, 4, 5].map(person),
          families: [
            { id: 1, partners: [], children: [1, 2, 3] },
            { id: 2, partners: [2, 4], children: [5] },
          ],
        },
        oldest,
      );
      expectNoOverlaps(siblings);
      const places = [1, 2, 3].map((id) => along(byId(siblings, id), oldest));
      expect(places).toEqual([...places].sort((a, b) => a - b));
      const { x, y, width, height } = siblings.bounds;
      const stub = siblings.links.find((link) => link.key === "siblings:1");
      for (const id of [1, 2, 3]) {
        const link = siblings.links.find((item) => item.key === `sibling:1:${id}`);
        if (!link || !stub) throw new Error("no line");
        const line = points(link.path);
        expectPoint(line[0], points(stub.path).at(-1) as [number, number]);
        expectPoint(line.at(-1), edge(byId(siblings, id), oldest));
        // Outside the boxes, but inside the bounds of the chart.
        for (const { area } of [link, stub]) {
          expect(siblings.boxes.filter((box) => crosses(area, rectangle(box)))).toEqual([]);
          expect(area.x0).toBeGreaterThanOrEqual(x);
          expect(area.y0).toBeGreaterThanOrEqual(y);
          expect(area.x1).toBeLessThanOrEqual(x + width);
          expect(area.y1).toBeLessThanOrEqual(y + height);
        }
      }
    });

    it("keeps the order of the partners and finds a person", () => {
      expect(along(byId(layout, 1), oldest)).toBeLessThan(along(byId(layout, 2), oldest));
      const { x, y, height } = byId(layout, 9);
      expect(nearestCopy(layout, 9, 3)).toEqual({ x: x + BOX_WIDTH / 2, y: y + height / 2 });
    });
  });
});
