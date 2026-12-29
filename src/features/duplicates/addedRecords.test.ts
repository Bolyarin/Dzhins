import { describe, expect, it } from "vitest";
import { addedRecords, isBetween } from "./addedRecords";

const added = { tree: "C:\\Желеви.dzhins", last: { person: 10, place: 5, source: 0 } };

describe("the records of an added tree", () => {
  it("count only for the tree they were added into", () => {
    expect(addedRecords({ added }, added.tree)).toBe(added);
    expect(addedRecords({ added }, "C:\\Петрови.dzhins")).toBeNull();
    expect(addedRecords(null, added.tree)).toBeNull();
    expect(addedRecords({ newPerson: 1 }, added.tree)).toBeNull();
  });

  it("are between when one is old and the other added", () => {
    expect(isBetween(added, "person", { first: 10, second: 11 })).toBe(true);
    expect(isBetween(added, "person", { first: 9, second: 10 })).toBe(false);
    expect(isBetween(added, "person", { first: 11, second: 12 })).toBe(false);
    expect(isBetween(added, "place", { first: 5, second: 10 })).toBe(true);
    expect(isBetween(added, "source", { first: 1, second: 2 })).toBe(false);
  });
});
