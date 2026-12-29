import { describe, expect, it } from "vitest";
import type { PlaceSummary } from "../../api/places";
import { buildPlaceIndex, exactPlace, findPlaces, placeAndDescendants } from "./placeIndex";

const place = (
  id: number,
  name: string,
  parentId: number | null = null,
  otherNames: string[] = [],
  eventCount = 0,
): PlaceSummary => ({
  id,
  parentId,
  kind: "other",
  name,
  otherNames,
  latitude: null,
  longitude: null,
  eventCount,
});

const index = buildPlaceIndex([
  place(1, "България"),
  place(2, "Пловдив", 1),
  place(3, "Баня", 2),
  place(4, "Асеновград", 2, ["Станимака"]),
  place(5, "Гърция"),
  place(6, "Солун", 5, ["Thessaloniki"]),
]);

describe("place index", () => {
  it("gives every place its full name and sorts by it", () => {
    expect(index.byId.get(3)?.title).toBe("Баня, Пловдив, България");
    expect(index.items.map((item) => item.title)).toEqual([
      "Асеновград, Пловдив, България",
      "Баня, Пловдив, България",
      "България",
      "Гърция",
      "Пловдив, България",
      "Солун, Гърция",
    ]);
    expect(index.children.get(2)?.map((item) => item.place.name)).toEqual(["Асеновград", "Баня"]);
    expect(index.children.get(null)?.map((item) => item.place.name)).toEqual([
      "България",
      "Гърция",
    ]);
  });

  it("finds places by any name, in either alphabet", () => {
    const titles = (query: string) => findPlaces(index, query).map((item) => item.title);
    expect(titles("Stanimaka")).toEqual(["Асеновград, Пловдив, България"]);
    expect(titles("thessaloniki")).toEqual(["Солун, Гърция"]);
    expect(titles("баня пловдив")).toEqual(["Баня, Пловдив, България"]);
    expect(titles("")).toHaveLength(6);
  });

  it("knows the places inside a place", () => {
    expect(placeAndDescendants(index, 1)).toEqual(new Set([1, 2, 3, 4]));
    expect(placeAndDescendants(index, 3)).toEqual(new Set([3]));
  });

  it("matches a typed full name exactly, ignoring case and spaces", () => {
    expect(exactPlace(index, " баня,ПЛОВДИВ ,  България ")?.place.id).toBe(3);
    expect(exactPlace(index, "Баня")).toBeUndefined();
    expect(exactPlace(index, "")).toBeUndefined();
  });

  it("adds up the events of a place and all places inside it", () => {
    const { byId } = buildPlaceIndex([
      place(3, "Света Неделя", 2, [], 2),
      place(1, "България"),
      place(2, "София", 1, [], 5),
      place(4, "Варна", 1, [], 1),
      place(5, "Гърция"),
    ]);
    const totals = [1, 2, 3, 4, 5].map((id) => byId.get(id)?.totalEvents);
    expect(totals).toEqual([8, 7, 2, 1, 0]);
    expect(byId.get(2)?.place.eventCount).toBe(5);
  });

  it("survives a loop in the data", () => {
    const broken = buildPlaceIndex([place(1, "A", 2, [], 1), place(2, "B", 1, [], 2)]);
    expect(broken.byId.get(1)?.totalEvents).toBe(3);
    expect(broken.byId.get(1)?.title.split(", ").length).toBeLessThanOrEqual(20);
  });
});
