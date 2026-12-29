import { describe, expect, it } from "vitest";
import type { AncestorNode, PersonBrief } from "../../api/families";
import { emptyName } from "../../api/people";
import type { LabelColor } from "../../api/relations";
import i18n from "../../i18n";
import type { PersonClan } from "../clans/useClans";
import { DEFAULT_BOX_SETTINGS, type BoxSettings } from "../family/boxSettings";
import { boxContent } from "./boxContent";
import { exportDrawing, svgOf, type DrawingOptions } from "./exportDrawing";
import { layoutFan } from "./fan";
import { layoutChart, type PlacedBox } from "./layout";

const person = (id: number, extra: Partial<PersonBrief> = {}): PersonBrief => ({
  id,
  sex: "male",
  name: { ...emptyName(), given: "Иван", surname: "Желев" },
  birth: { kind: "plain", start: { year: 1890 } },
  death: null,
  birthPlace: "Копривщица",
  birthTime: null,
  birthRegistered: null,
  deceased: false,
  photo: null,
  ...extra,
});

const node = (who: PersonBrief, parents: AncestorNode[] = []): AncestorNode => ({
  person: who,
  parents,
  hasMore: false,
});

const clan = (id: number, name: string, color: LabelColor): PersonClan => ({
  clan: { id, name, color, note: "" },
  founder: null,
});
const ZHELEVI = clan(1, "Желеви", "green");
const LONG = clan(2, "Хаджигенчовобейските наследници от Копривщица", "red");

function content(
  settings: Partial<BoxSettings>,
  clans: PersonClan[],
  box: Partial<PlacedBox> = {},
) {
  const placed = { ...layoutChart("ancestors", node(person(1))).boxes[0]!, ...box };
  const all = { ...DEFAULT_BOX_SETTINGS, ...settings };
  return boxContent(placed, clans, all, "givenSurname", i18n.t);
}

describe("the clan in a chart box", () => {
  it("is left out by default", () => {
    expect(content({}, [ZHELEVI])).toEqual(content({}, []));
    expect(content({}, [ZHELEVI])).toMatchObject({ color: "#4a8fe7", firstLine: 30.5 });
  });

  it("has a dot and a line between the birth place and the partners", () => {
    const { lines } = content({ clan: true, birthPlace: true }, [ZHELEVI], {
      height: 88,
      partners: [person(2)],
    });
    expect(lines.map((line) => line.text)).toEqual(["р. 1890", "Копривщица", "Желеви", "⚭ Иван"]);
    expect(lines.map((line) => line.dot?.color)).toEqual([
      undefined,
      undefined,
      "#40c057",
      undefined,
    ]);
    expect(content({ clan: true }, []).lines).toHaveLength(1);
  });

  it("shortens the name but never the number of the other clans", () => {
    const text = content({ clan: true }, [LONG, ZHELEVI]).lines[1]?.text;
    expect(text).toMatch(/^Хаджигенч.*… \+1$/);
  });

  it("moves the lines closer only when the box is full", () => {
    const full = content({ clan: true, birthPlace: true }, [ZHELEVI]);
    expect(full.firstLine).toBe(18);
    expect(full.lines.map((line) => line.y)).toEqual([33, 47, 61]);
    const tall = content({ clan: true, birthPlace: true }, [ZHELEVI], {
      height: 88,
      partners: [person(2)],
    });
    expect(tall.firstLine).toBe(19);
    expect(content({ clan: true }, [ZHELEVI]).lines.map((line) => line.y)).toEqual([39, 54]);
  });

  it("keeps the name of a deceased person away from the cross", () => {
    const name = { ...emptyName(), given: "Константин", surname: "Хаджигенчовобейски" };
    const of = (deceased: boolean) =>
      content({}, [], { person: person(1, { name, deceased }) }).nameText.length;
    expect(of(true)).toBeLessThan(of(false));
  });
});

describe("the colour by clan", () => {
  const options = (settings: Partial<BoxSettings>): DrawingOptions => ({
    t: i18n.t,
    settings: { ...DEFAULT_BOX_SETTINGS, photo: false, ...settings },
    nameFormat: "givenSurname",
    clansOf: (id) => (id === 1 ? [ZHELEVI] : []),
    centre: 99,
    photos: new Map(),
    marriageSign: "⚭",
    title: null,
  });
  const root = node(person(1), [node(person(2))]);

  it("is hex in the exported boxes; without a clan there is no strip", () => {
    const layout = layoutChart("ancestors", root);
    const svg = svgOf(exportDrawing({ kind: "boxes", layout }, options({ colorByClan: true })));
    expect(svg.match(/height="4" rx="2" fill="[^"]+"/g)).toEqual([
      'height="4" rx="2" fill="#40c057"',
    ]);
    expect(svg).not.toContain("var(");
    expect(svg).not.toContain("Желеви");
    const line = svgOf(exportDrawing({ kind: "boxes", layout }, options({ clan: true })));
    expect(line).toMatch(/r="4" fill="#40c057"\/><text [^>]+>Желеви</);
    expect(line.match(/fill="#4a8fe7"/g)).toHaveLength(2);
  });

  it("fills the fan; a place without a clan is only outlined", () => {
    const chart = { kind: "fan", fan: layoutFan(root, 2) } as const;
    const svg = svgOf(exportDrawing(chart, options({ colorByClan: true })));
    expect(svg.match(/fill="#40c057"/g)).toHaveLength(1);
    expect(svg).toContain('fill="#ffffff" stroke="#dee2e6" stroke-width="1.5"');
    expect(svg).not.toContain("#4a8fe7");
  });
});
