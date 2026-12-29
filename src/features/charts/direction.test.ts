import { describe, expect, it } from "vitest";
import type { AncestorNode, DescendantNode, PersonBrief, WholeTree } from "../../api/families";
import { emptyName } from "../../api/people";
import { layoutChart, layoutHourglass, type ChartLayout } from "./layout";
import { layoutWhole } from "./whole";

const person = (id: number): PersonBrief => ({
  id,
  sex: "unknown",
  name: { ...emptyName(), given: `П${id}` },
  birth: null,
  death: null,
  birthPlace: "",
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
        // 10 is a generation above 6: the line of the couple is slanted.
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
      "-150,36 272,308",
      "-150,36 -118,36",
      "118,36 118,94 256,94 256,136",
      "118,36 118,94 -12,94 -12,136",
      "638,36 638,114 508,114 508,136",
      "382,172 382,230 382,230 382,272",
      "-12,208 -12,240 -12,240 -12,272",
    ]);
  });
});
