import { describe, expect, it } from "vitest";
import type { AncestorNode, PersonBrief } from "../../api/families";
import { emptyName } from "../../api/people";
import { FAN_CENTRE_RADIUS, fanMark, layoutFan, ringPath } from "./fan";

function person(id: number, sex: PersonBrief["sex"]): PersonBrief {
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

const node = (
  id: number,
  sex: PersonBrief["sex"],
  parents: AncestorNode[] = [],
  hasMore = false,
): AncestorNode => ({ person: person(id, sex), parents, hasMore });

/** The angle (degrees, 0 = up) of the middle of a place, from where its texts go. */
const angle = (place: { x: number; y: number }) => (Math.atan2(place.x, -place.y) * 180) / Math.PI;

describe("fan layout", () => {
  it("puts the father's line on the left and the mother's on the right", () => {
    const root = node(1, "male", [
      node(2, "male", [node(4, "male"), node(5, "female")]),
      node(3, "female", [node(6, "female")]),
    ]);
    const fan = layoutFan(root, 3);
    const at = (id: number) => fan.places.find((place) => place.person?.id === id);

    expect(at(1)?.ring).toBe(0);
    expect(at(1)?.text.kind).toBe("centre");
    expect(angle(at(2) as never)).toBeCloseTo(-45, 1);
    expect(angle(at(3) as never)).toBeCloseTo(45, 1);
    expect(angle(at(4) as never)).toBeCloseTo(-67.5, 1);
    expect(angle(at(5) as never)).toBeCloseTo(-22.5, 1);
    // A lone mother goes to the mother's place; the father's place is empty.
    expect(angle(at(6) as never)).toBeCloseTo(67.5, 1);
    const empty = fan.places.filter((place) => place.person === null);
    expect(empty.map((place) => place.key)).toEqual(["2:2"]);
    expect(angle(empty[0] as never)).toBeCloseTo(22.5, 1);
    expect(fan.places).toHaveLength(7);
  });

  it("stops at the last generation, with the 'more' mark and empty places next to people", () => {
    const root = node(1, "male", [node(2, "male", [], true)]);
    const fan = layoutFan(root, 2);
    expect(fan.places.map((place) => [place.key, place.person?.id ?? null])).toEqual([
      ["0:0", 1],
      ["1:0", 2],
      ["1:1", null],
    ]);
    expect(fan.places[1]?.hasMore).toBe(true);
    // The half circle and the room for the marks.
    expect(fan.bounds.width).toBe(2 * (FAN_CENTRE_RADIUS + 80 + 16));
    expect(fan.bounds.y).toBe(-(FAN_CENTRE_RADIUS + 80 + 16));
  });

  it("turns the texts along the radius further out and drops them where there is no room", () => {
    let root = node(1, "male");
    // Only fathers: the leftmost place of every ring.
    for (let id = 2; id <= 10; id++) root = node(id, "male", [root]);
    const fan = layoutFan(root, 10);
    const leftmost = (ring: number) =>
      fan.places.find((place) => place.ring === ring && place.person !== null);
    expect(leftmost(3)?.text.kind).toBe("arc");
    expect(leftmost(4)?.text).toMatchObject({ kind: "radial", width: 134 });
    expect(leftmost(4)?.lines).toBe(2);
    expect(leftmost(7)?.lines).toBe(1);
    expect(leftmost(9)?.lines).toBe(0);
    // On the left the radial texts read inwards: turned less than a quarter.
    const rotate = (leftmost(4)?.text as { rotate: number }).rotate;
    expect(Math.abs(rotate)).toBeLessThan(90);
  });

  it("draws the half disc and the parts of the rings", () => {
    expect(ringPath(0, 100, -Math.PI / 2, Math.PI / 2)).toBe("M-100,0A100,100 0 0 1 100,0L0,0Z");
    expect(ringPath(100, 180, -Math.PI / 2, 0)).toBe(
      "M-180,0A180,180 0 0 1 0,-180L0,-100A100,100 0 0 0 -100,0Z",
    );
  });
});

describe("the check of a chosen person on the fan", () => {
  it("is inside the place, near its outer edge, and gets smaller where there is no room", () => {
    let root = node(1, "male");
    for (let id = 2; id <= 10; id++) root = node(id, "male", [root]);
    const fan = layoutFan(root, 10);
    for (const place of fan.places) {
      const mark = fanMark(place);
      const span = 180 / 2 ** place.ring;
      const index = Number(place.key.split(":")[1]);
      expect(angle(mark)).toBeGreaterThan(-90 + index * span);
      expect(angle(mark)).toBeLessThan(-90 + (index + 1) * span);
      expect(mark.radius).toBeGreaterThan(0);
      expect(mark.radius).toBeLessThanOrEqual(8);
      if (place.ring > 0) {
        expect(Math.hypot(mark.x, mark.y)).toBeGreaterThan(Math.hypot(place.x, place.y));
      }
    }
    const last = fan.places.find((place) => place.ring === 9);
    expect(fanMark(fan.places[1] as never).radius).toBe(8);
    expect(fanMark(last as never).radius).toBeLessThan(8);
  });
});
