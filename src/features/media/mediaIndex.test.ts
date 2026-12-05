import { describe, expect, it } from "vitest";
import type { MediaSummary } from "../../api/media";
import i18n from "../../i18n";
import { centredSquare, cropFromArea, squareAround } from "./crop";
import { DEFAULT_FILTER, buildMediaItems, filterMedia, formatSize, mediaTitle } from "./mediaIndex";

function media(id: number, overrides: Partial<MediaSummary> = {}): MediaSummary {
  return {
    id,
    kind: "photo",
    title: "",
    fileName: `IMG_${id}.jpg`,
    date: null,
    dateSort: null,
    description: "",
    addedAt: id,
    key: `k${id}`,
    thumbnail: true,
    size: 100,
    linkCount: 1,
    width: 800,
    height: 600,
    tag: null,
    ...overrides,
  };
}

const items = buildMediaItems([
  media(1, { title: "Сватбата на Иван", dateSort: 2_420_000 }),
  media(2, { kind: "document", fileName: "акт.pdf", linkCount: 0, dateSort: 2_410_000 }),
  media(3, { description: "Баба Мария пред къщата" }),
  media(4, { kind: "video", fileName: "Birthday.mp4", linkCount: 0 }),
]);
const ids = (list: MediaSummary[]) => list.map((item) => item.id);

describe("the gallery filter", () => {
  it("shows the newest first by default", () => {
    expect(ids(filterMedia(items, DEFAULT_FILTER))).toEqual([4, 3, 2, 1]);
  });

  it("searches titles, file names and descriptions in Latin or Cyrillic", () => {
    expect(ids(filterMedia(items, { ...DEFAULT_FILTER, query: "svatba" }))).toEqual([1]);
    expect(ids(filterMedia(items, { ...DEFAULT_FILTER, query: "akt" }))).toEqual([2]);
    expect(ids(filterMedia(items, { ...DEFAULT_FILTER, query: "мария къща" }))).toEqual([3]);
    expect(ids(filterMedia(items, { ...DEFAULT_FILTER, query: "birthday" }))).toEqual([4]);
  });

  it("filters by kind and by being unlinked", () => {
    expect(ids(filterMedia(items, { ...DEFAULT_FILTER, kind: "document" }))).toEqual([2]);
    expect(ids(filterMedia(items, { ...DEFAULT_FILTER, unlinkedOnly: true }))).toEqual([4, 2]);
  });

  it("sorts by title (Cyrillic first) and by date, undated last", () => {
    expect(ids(filterMedia(items, { ...DEFAULT_FILTER, sort: "title" }))).toEqual([2, 1, 4, 3]);
    expect(ids(filterMedia(items, { ...DEFAULT_FILTER, sort: "date" }))).toEqual([2, 1, 4, 3]);
  });

  it("names a media item by its title or file name", () => {
    expect(mediaTitle({ title: "", fileName: "a.jpg" })).toBe("a.jpg");
    expect(mediaTitle({ title: "Сватба", fileName: "a.jpg" })).toBe("Сватба");
  });
});

describe("sizes", () => {
  it("are shown in the units of the language", async () => {
    await i18n.changeLanguage("bg");
    const t = i18n.t.bind(i18n);
    const clean = (text: string) => text.replace(/\s/g, " ");
    expect(clean(formatSize(512, t))).toBe("512 Б");
    expect(clean(formatSize(2_500_000, t))).toBe("2,4 МБ");
    expect(clean(formatSize(30 * 1024 * 1024 * 1024, t))).toBe("30 ГБ");
    await i18n.changeLanguage("en");
    expect(clean(formatSize(1536, i18n.t.bind(i18n)))).toBe("1.5 KB");
  });
});

describe("crops", () => {
  it("start as the largest centred square", () => {
    expect(centredSquare(800, 600)).toEqual({ x: 1250, y: 0, width: 7500, height: 10_000 });
    expect(centredSquare(600, 800)).toEqual({ x: 0, y: 1250, width: 10_000, height: 7500 });
    expect(centredSquare(null, null)).toEqual({ x: 0, y: 0, width: 10_000, height: 10_000 });
  });

  it("turn the cropper's percentages into ten-thousandths inside the picture", () => {
    expect(cropFromArea({ x: 12.5, y: 0, width: 75, height: 100 })).toEqual({
      x: 1250,
      y: 0,
      width: 7500,
      height: 10_000,
    });
    expect(cropFromArea({ x: -1, y: 90, width: 120, height: 20 })).toEqual({
      x: 0,
      y: 9000,
      width: 10_000,
      height: 1000,
    });
  });
});

describe("the crop around a tag", () => {
  it("is a square a little bigger than the tag, kept inside the picture", () => {
    // A 1000 × 500 picture with a 100 × 100 face in the middle.
    const square = squareAround({ x: 4500, y: 4000, width: 1000, height: 2000 }, 1000, 500);
    expect(square).toEqual({ x: 4300, y: 3600, width: 1400, height: 2800 });
    // A face at the corner: the square moves inside.
    const corner = squareAround({ x: 0, y: 0, width: 1000, height: 2000 }, 1000, 500);
    expect(corner).toEqual({ x: 0, y: 0, width: 1400, height: 2800 });
    // Without the size of the picture: the tag itself.
    expect(squareAround({ x: 1, y: 2, width: 3, height: 4 }, null, null)).toEqual({
      x: 1,
      y: 2,
      width: 3,
      height: 4,
    });
  });
});
