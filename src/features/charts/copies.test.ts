import { describe, expect, it } from "vitest";
import type { AncestorNode } from "../../api/families";
import { emptyName } from "../../api/people";
import { nearestCopy } from "./copies";
import { layoutFan } from "./fan";
import { BOX_WIDTH, layoutChart } from "./layout";

const ancestor = (id: number, parents: AncestorNode[] = []): AncestorNode => ({
  person: {
    id,
    sex: "male",
    name: { ...emptyName(), given: `Човек ${id}` },
    birth: null,
    death: null,
    birthPlace: "",
    birthTime: null,
    birthRegistered: null,
    deceased: false,
    photo: null,
  },
  parents,
  hasMore: false,
});

// Person 9 is a great-grandparent by the father and a grandparent by the mother.
const root = ancestor(1, [
  ancestor(2, [ancestor(4, [ancestor(9)])]),
  { ...ancestor(3, [ancestor(9)]), person: { ...ancestor(3).person, sex: "female" } },
]);

describe("the nearest copy of a person", () => {
  it("is the box nearest to the person in the centre", () => {
    const layout = layoutChart("ancestors", root);
    const drawn = layout.boxes.filter((box) => box.person.id === 9);
    expect(drawn).toHaveLength(2);
    const nearest = drawn.reduce((a, b) => (a.x < b.x ? a : b));
    expect(nearestCopy(layout, 9, 1)).toEqual({
      x: nearest.x + BOX_WIDTH / 2,
      y: nearest.y + nearest.height / 2,
    });
  });

  it("is the place in the inner ring of the fan", () => {
    const fan = layoutFan(root, 5);
    const inner = fan.places.find((place) => place.person?.id === 9 && place.ring === 2);
    expect(inner).toBeDefined();
    expect(nearestCopy(fan, 9, 1)).toEqual({ x: inner?.x, y: inner?.y });
  });

  it("is null for a person who is not in the chart", () => {
    expect(nearestCopy(layoutChart("ancestors", root), 77, 1)).toBeNull();
  });
});
