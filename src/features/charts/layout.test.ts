import { describe, expect, it } from "vitest";
import type { AncestorNode, DescendantNode, PersonBrief } from "../../api/families";
import { emptyName } from "../../api/people";
import {
  BOX_HEIGHT,
  BOX_WIDTH,
  DESCENDANT_BOX_HEIGHT,
  fitText,
  fitTransform,
  layoutChart,
  layoutHourglass,
} from "./layout";

function person(id: number, given: string, sex: PersonBrief["sex"] = "unknown"): PersonBrief {
  return {
    id,
    sex,
    name: { ...emptyName(), given },
    birth: null,
    death: null,
    birthPlace: "",
    birthTime: null,
    birthRegistered: null,
    deceased: false,
    photo: null,
  };
}

const ancestor = (id: number, given: string, parents: AncestorNode[] = []): AncestorNode => ({
  person: person(id, given),
  parents,
  hasMore: false,
});

describe("chart layout", () => {
  it("puts ancestors to the right, father above mother", () => {
    const root = ancestor(1, "Иван", [
      ancestor(2, "Георги", [ancestor(4, "Стоян")]),
      ancestor(3, "Мария"),
    ]);
    const layout = layoutChart("ancestors", root);
    const at = (id: number) => layout.boxes.find((box) => box.person.id === id);
    expect(layout.boxes).toHaveLength(4);
    expect(at(1)?.x).toBe(0);
    expect(at(2)?.x).toBeGreaterThanOrEqual(BOX_WIDTH);
    expect(at(2)?.x).toBe(at(3)?.x);
    expect(at(4)?.x).toBeGreaterThan(at(2)?.x ?? 0);
    expect(at(2)?.y ?? 0).toBeLessThan(at(3)?.y ?? 0);
    // The parents' boxes do not overlap.
    expect((at(3)?.y ?? 0) - (at(2)?.y ?? 0)).toBeGreaterThanOrEqual(BOX_HEIGHT);
    expect(layout.links).toHaveLength(3);
    expect(layout.links[0]?.path).toMatch(/^M220,/);
    expect(layout.boxHeight).toBe(BOX_HEIGHT);
  });

  it("puts descendants below, with room for the partners line", () => {
    const root: DescendantNode = {
      person: person(1, "Иван"),
      partners: [person(2, "Елена")],
      hasMore: false,
      children: [3, 4].map((id) => ({
        person: person(id, `Дете ${id}`),
        partners: [],
        children: [],
        hasMore: true,
      })),
    };
    const layout = layoutChart("descendants", root);
    const [parent, first, second] = layout.boxes;
    expect(layout.boxHeight).toBe(DESCENDANT_BOX_HEIGHT);
    expect(first?.y).toBeGreaterThan((parent?.y ?? 0) + DESCENDANT_BOX_HEIGHT);
    expect(first?.y).toBe(second?.y);
    expect(Math.abs((second?.x ?? 0) - (first?.x ?? 0))).toBeGreaterThanOrEqual(BOX_WIDTH);
    expect(first?.hasMore).toBe(true);
    expect(parent?.partners[0]?.name.given).toBe("Елена");
  });

  it("gives a person who appears twice two boxes with different keys", () => {
    const shared = ancestor(9, "Общ прадядо");
    const root = ancestor(1, "Аз", [ancestor(2, "Баща", [shared]), ancestor(3, "Майка", [shared])]);
    const keys = layoutChart("ancestors", root).boxes.map((box) => box.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("fits the bounds into the screen without enlarging", () => {
    const small = fitTransform(
      { x: 0, y: 0, width: 200, height: 100 },
      { width: 1000, height: 600 },
    );
    expect(small.k).toBe(1);
    expect(small.x).toBe(400);
    const big = fitTransform(
      { x: -500, y: 0, width: 4000, height: 2000 },
      { width: 1064, height: 564 },
    );
    expect(big.k).toBeCloseTo(0.25);
    expect(big.x).toBeCloseTo((1064 - 4000 * big.k) / 2 + 500 * big.k);
  });

  it("cuts texts that would not fit", () => {
    expect(fitText("Иван", 160, 13)).toBe("Иван");
    const long = fitText("Христофор Константинов Хаджипетров-Стоянов", 160, 13);
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBeLessThan(25);
  });
});

describe("hourglass layout", () => {
  it("puts the ancestors above the person and the descendants below", () => {
    const ancestors = ancestor(1, "Иван", [
      ancestor(2, "Георги", [ancestor(4, "Стоян")]),
      ancestor(3, "Мария"),
    ]);
    const descendants: DescendantNode = {
      person: person(1, "Иван"),
      partners: [person(5, "Елена")],
      children: [
        { person: person(6, "Анна"), partners: [], children: [], hasMore: true },
        { person: person(7, "Петър"), partners: [], children: [], hasMore: false },
      ],
      hasMore: false,
    };
    const layout = layoutHourglass(ancestors, descendants);
    const at = (id: number) => {
      const found = layout.boxes.filter((box) => box.person.id === id);
      expect(found).toHaveLength(1);
      return found[0] as (typeof layout.boxes)[number];
    };
    expect(layout.boxes).toHaveLength(6);

    const ivan = at(1);
    expect(ivan.y).toBe(0);
    expect(ivan.height).toBe(DESCENDANT_BOX_HEIGHT);
    expect(ivan.partners.map((p) => p.name.given)).toEqual(["Елена"]);
    // Parents above, the father on the left, centred over the person.
    expect(at(2).y + BOX_HEIGHT).toBeLessThan(0);
    expect(at(2).x).toBeLessThan(at(3).x);
    expect((at(2).x + at(3).x) / 2).toBeCloseTo(ivan.x);
    expect(at(4).y).toBeLessThan(at(2).y);
    expect(at(2).moreAt).toBe("top");
    expect(at(2).height).toBe(BOX_HEIGHT);
    // Children below.
    expect(at(6).y).toBeGreaterThan(DESCENDANT_BOX_HEIGHT);
    expect(at(6).moreAt).toBe("bottom");
    // A line for each parent and each child; the bounds hold all the boxes.
    expect(layout.links).toHaveLength(5);
    expect(layout.bounds.y).toBe(at(4).y);
    expect(layout.bounds.y + layout.bounds.height).toBe(at(6).y + DESCENDANT_BOX_HEIGHT);
    expect(new Set(layout.boxes.map((box) => box.key)).size).toBe(6);
  });
});
