import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import { beforeEach, describe, expect, it } from "vitest";
import type { PersonBrief } from "../../api/families";
import type { ReportEvent, ReportPerson } from "../../api/reports";
import i18n from "../../i18n";
import { formatDate, type DateValue } from "../../lib/dates";
import {
  ancestorsDoc,
  descendantsDoc,
  familyDoc,
  generationOf,
  noteParagraphs,
  profileDoc,
  type ReportContext,
} from "./reportDocs";

const inYear = (year: number): DateValue => ({ kind: "plain", start: { year } });

function person(
  id: number,
  given: string,
  sex: PersonBrief["sex"],
  born: number | null,
  died: number | null = null,
): PersonBrief {
  return {
    id,
    sex,
    name: {
      prefix: "",
      given,
      patronymic: "",
      surname: sex === "female" ? "Петрова" : "Петров",
      birthSurname: "",
      nickname: "",
      suffix: "",
    },
    birth: born === null ? null : inYear(born),
    death: died === null ? null : inYear(died),
    birthPlace: "",
    birthTime: null,
    birthRegistered: null,
    // Living unless dead or born long ago, as in spec 5.1.
    deceased: died !== null || (born !== null && born < 1916),
    photo: null,
  };
}

function event(kind: ReportEvent["kind"], year: number, place = "", description = ""): ReportEvent {
  return {
    kind,
    customKind: "",
    date: inYear(year),
    time: null,
    registered: null,
    bothRites: false,
    place,
    description,
  };
}

/** A person with a birth (in Баня) and, if dead, a death. */
function withLife(brief: PersonBrief): ReportPerson {
  const events = [event("birth", brief.birth?.start?.year ?? 0, "Баня")];
  if (brief.death?.start) events.push(event("death", brief.death.start.year));
  return { person: brief, events };
}

const ivan = person(1, "Иван", "male", 1890, 1960);
const elena = person(2, "Елена", "female", 1895, 1970);
const georgi = person(3, "Георги", "male", 1860, 1920);
const mara = person(4, "Мара", "female", 1865, 1940);
const anna = person(5, "Анна", "female", 1920, 2001);
const stoyanka = person(6, "Стоянка", "female", 1930, 1999);
const vela = person(7, "Вела", "female", 1975);

let ctx: ReportContext;
beforeEach(() => {
  ctx = {
    t: i18n.t,
    formatDate: (value) => (value ? formatDate(value, { language: "bg", style: "long" }) : ""),
    formatName: (name) => [name.given, name.surname].filter(Boolean).join(" "),
    hideLiving: false,
    treeName: "Желеви",
    created: "6 дек. 2026",
  };
});

/** All the text of a node: runs of text together, columns with spaces, stacked lines with "; ". */
function flat(node: Content | undefined): string {
  if (node === undefined || node === null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flat).join("");
  const n = node as unknown as Record<string, unknown>;
  if ("text" in n) return flat(n.text as Content);
  if ("columns" in n) return (n.columns as Content[]).map(flat).filter(Boolean).join(" ");
  for (const key of ["stack", "ul", "ol"]) {
    if (key in n) return (n[key] as Content[]).map(flat).filter(Boolean).join("; ");
  }
  return "";
}

/** The text of a document's content, line by line; a table row is one line, its cells split by " | ". */
function lines(doc: TDocumentDefinitions): string[] {
  const out: string[] = [];
  const add = (node: Content) => {
    if (typeof node === "object" && node !== null && !Array.isArray(node)) {
      const n = node as unknown as Record<string, unknown>;
      for (const key of ["stack", "ul", "ol"]) {
        if (key in n) {
          (n[key] as Content[]).forEach(add);
          return;
        }
      }
      if ("table" in n) {
        for (const row of (n.table as { body: Content[][] }).body) {
          out.push(row.map(flat).filter(Boolean).join(" | "));
        }
        return;
      }
    }
    const text = flat(node);
    if (text) out.push(text);
  };
  (doc.content as Content[]).forEach(add);
  return out;
}

describe("report documents", () => {
  it("a profile lists the events, relatives, couples, note and sources", () => {
    const doc = profileDoc(
      {
        person: {
          person: ivan,
          events: [
            event("birth", 1890, "Баня, България"),
            event("occupation", 1912, "", "учител"),
            event("death", 1960),
          ],
        },
        otherNames: [],
        clans: [],
        parents: [georgi, mara],
        siblings: [{ person: stoyanka, half: true, position: "older" }],
        couples: [
          {
            family: 10,
            kind: "marriage",
            partner: elena,
            events: [event("church_marriage", 1919, "Баня")],
            children: [anna],
          },
          { family: 11, kind: "marriage", partner: stoyanka, events: [], children: [] },
        ],
        note: "<p>Първи ред.</p><p>Втори   ред.</p>",
        sources: [
          { title: "Регистър", page: "с. 12" },
          { title: "Спомени", page: "" },
        ],
      },
      ctx,
    );
    expect(lines(doc)).toEqual([
      "Иван Петров",
      "1890–1960",
      "Събития",
      "Събитие | Дата | Място и описание",
      "Раждане | 1890 | Баня, България",
      "Професия | 1912 | учител",
      "Смърт | 1960",
      "Родители",
      "Георги Петров (1860–1920)",
      "Мара Петрова (1865–1940)",
      "Братя и сестри",
      "Стоянка Петрова (1930–1999), полусестра",
      "С Елена Петрова (1895–1970)",
      "Църковен брак: 1919, Баня",
      "Деца",
      "Анна Петрова (1920–2001)",
      // Bulgarian says "със" before с.
      "Със Стоянка Петрова (1930–1999)",
      "Деца",
      "Няма.",
      "Бележка",
      "Първи ред.",
      "Втори ред.",
      "Източници",
      "Регистър, с. 12",
      "Спомени",
    ]);
    expect(doc.info?.title).toBe("Иван Петров");
  });

  it("a profile has the time, when a birth was registered and a marriage with both rites", () => {
    const day = (year: number, month: number, day: number): DateValue => ({
      kind: "plain",
      start: { year, month, day },
    });
    const doc = profileDoc(
      {
        person: {
          person: ivan,
          events: [
            {
              ...event("birth", 1890, "Баня"),
              date: day(1890, 3, 5),
              time: "14:30",
              registered: day(1891, 4, 12),
            },
          ],
        },
        otherNames: [],
        clans: [],
        parents: [],
        siblings: [],
        couples: [
          {
            family: 10,
            kind: "marriage",
            partner: elena,
            events: [
              {
                ...event("civil_marriage", 1919, "Баня"),
                date: day(1919, 9, 14),
                time: "11:00",
                bothRites: true,
              },
            ],
            children: [],
          },
        ],
        note: "",
        sources: [],
      },
      ctx,
    );
    const text = lines(doc);
    expect(text).toContain("Раждане | 5 март 1890, 14:30 (записан 12 апр. 1891) | Баня");
    expect(text).toContain("Граждански и църковен брак: 14 септ. 1919, 11:00, Баня");
  });

  it("a profile lists the clans, the inherited ones first", () => {
    const petko = person(9, "Петко", "male", 1970);
    const report = {
      person: { person: ivan, events: [] },
      otherNames: [],
      clans: [
        { name: "Ангелови", note: "", founder: null },
        { name: "Желеви", note: "От <b>Жельо</b>,\nкойто дошъл от Баня.", founder: georgi },
        { name: "Баневи", note: "", founder: petko },
      ],
      parents: [],
      siblings: [],
      couples: [],
      note: "",
      sources: [],
    };
    const clans = () => lines(profileDoc(report, ctx)).slice(2, 8);
    expect(clans()).toEqual([
      "Джинсове",
      "Баневи — наследен по бащина линия от Петко Петров (р. 1970)",
      "Желеви — наследен по бащина линия от Георги Петров (1860–1920)",
      // Plain text with its lines; nothing is drawn for a clan without a description.
      "От <b>Жельо</b>,\nкойто дошъл от Баня.",
      "Ангелови — добавен ръчно",
      "Събития",
    ]);
    // A living founder is not named when the living are hidden.
    ctx.hideLiving = true;
    expect(clans()[1]).toBe("Баневи — наследен по бащина линия");
    expect(clans()[2]).toContain("от Георги Петров (1860–1920)");
  });

  it("leaves out the details of living people when asked", () => {
    ctx.hideLiving = true;
    const living = profileDoc(
      {
        person: withLife(vela),
        otherNames: [],
        clans: [
          { name: "Желеви", note: "От Жельо.", founder: null },
          { name: "Баневи", note: "", founder: person(9, "Петко", "male", 1860, 1920) },
        ],
        parents: [],
        siblings: [],
        couples: [],
        note: "<p>Тайна.</p>",
        sources: [],
      },
      ctx,
    );
    expect(lines(living)).toEqual(["Вела Петрова", "Подробностите за живите не са включени."]);

    const sheet = familyDoc(
      {
        family: 1,
        kind: "marriage",
        partners: [
          { person: withLife(anna), parents: [] },
          { person: withLife(person(8, "Петко", "male", 1970)), parents: [] },
        ],
        events: [event("civil_marriage", 1995)],
        children: [],
        note: "",
      },
      ctx,
    );
    const text = lines(sheet).join("\n");
    expect(text).toContain("Петко Петров\n");
    expect(text).not.toContain("1970");
    expect(text).not.toContain("Граждански брак");
  });

  it("a family group sheet has the partners, their parents, the couple and the children", () => {
    const doc = familyDoc(
      {
        family: 10,
        kind: "marriage",
        partners: [
          { person: withLife(ivan), parents: [georgi, mara] },
          { person: { person: elena, events: [] }, parents: [] },
        ],
        events: [event("church_marriage", 1919, "Баня")],
        children: [
          { person: withLife(anna), relations: ["biological", "biological"], partners: [georgi] },
          { person: withLife(stoyanka), relations: ["adopted", "adopted"], partners: [] },
        ],
        note: "",
      },
      ctx,
    );
    expect(lines(doc)).toEqual([
      "Семеен лист",
      "Иван Петров и Елена Петрова",
      "Иван Петров (1890–1960)",
      "Раждане: 1890, Баня",
      "Смърт: 1960",
      "Баща: Георги Петров (1860–1920)",
      "Майка: Мара Петрова (1865–1940)",
      "Елена Петрова (1895–1970)",
      "Няма дати.",
      "Събития на двойката",
      "Църковен брак: 1919, Баня",
      "Деца",
      "Име | Основни събития | Партньори",
      "1. | Анна Петрова | Раждане: 1920, Баня; Смърт: 2001 | Георги Петров (1860–1920)",
      "2. | Стоянка Петрова (осиновено) | Раждане: 1930, Баня; Смърт: 1999",
    ]);
  });

  it("ancestors are numbered and grouped by generation", async () => {
    expect([1, 2, 3, 4, 7, 8, 15, 16].map(generationOf)).toEqual([1, 2, 2, 3, 3, 4, 4, 5]);
    const doc = ancestorsDoc(
      [
        { number: 1, person: withLife(ivan) },
        { number: 2, person: withLife(georgi) },
        { number: 3, person: withLife(mara) },
        { number: 16, person: withLife(person(9, "Петко", "male", 1770, 1840)) },
      ],
      ctx,
    );
    expect(lines(doc)).toEqual([
      "Предци на Иван Петров",
      "Човекът",
      "1. Иван Петров (1890–1960); Раждане: 1890, Баня; Смърт: 1960",
      "Родители",
      "2. Георги Петров (1860–1920); Раждане: 1860, Баня; Смърт: 1920",
      "3. Мара Петрова (1865–1940); Раждане: 1865, Баня; Смърт: 1940",
      "5-о поколение",
      "16. Петко Петров (1770–1840); Раждане: 1770, Баня; Смърт: 1840",
    ]);

    await i18n.changeLanguage("en");
    try {
      const english = ancestorsDoc([{ number: 16, person: withLife(ivan) }], ctx);
      expect(lines(english)).toContain("Generation 5");
    } finally {
      await i18n.changeLanguage("bg");
    }
  });

  it("descendants go couple by couple with numbers like 1.2", () => {
    const leaf = (brief: PersonBrief, hasMore = false) => ({
      person: withLife(brief),
      couples: [],
      hasMore,
    });
    const doc = descendantsDoc(
      {
        person: withLife(ivan),
        couples: [
          {
            family: 10,
            partner: withLife(elena),
            events: [event("church_marriage", 1919, "Баня")],
            children: [
              {
                person: withLife(anna),
                couples: [{ family: 12, partner: null, events: [], children: [leaf(vela)] }],
                hasMore: false,
              },
            ],
          },
          { family: 11, partner: null, events: [], children: [leaf(stoyanka, true)] },
        ],
        hasMore: false,
      },
      ctx,
    );
    expect(lines(doc)).toEqual([
      "Потомци на Иван Петров",
      "Иван Петров (1890–1960)",
      "Раждане: 1890, Баня",
      "Смърт: 1960",
      "∞ Елена Петрова (1895–1970) — Църковен брак: 1919, Баня",
      "1 Анна Петрова (1920–2001)",
      "Раждане: 1920, Баня",
      "Смърт: 2001",
      "∞ неизвестен партньор",
      "1.1 Вела Петрова (р. 1975)",
      "Раждане: 1975, Баня",
      "∞ неизвестен партньор",
      "2 Стоянка Петрова (1930–1999)",
      "Раждане: 1930, Баня",
      "Смърт: 1999",
      "Има още потомци.",
    ]);
  });

  it("puts the title at the top of later pages and the tree and page at the bottom", () => {
    const doc = ancestorsDoc([{ number: 1, person: withLife(ivan) }], ctx);
    const header = doc.header as (page: number, pages: number) => unknown;
    const footer = doc.footer as (page: number, pages: number) => { columns: { text: string }[] };
    expect(header(1, 3)).toBeNull();
    expect(header(2, 3)).toMatchObject({ text: "Предци на Иван Петров" });
    expect(footer(2, 3).columns.map((column) => column.text)).toEqual([
      "Желеви · 6 дек. 2026",
      "стр. 2 от 3",
    ]);
    expect(doc.pageSize).toBe("A4");
  });

  it("turns a note into paragraphs", () => {
    expect(noteParagraphs("")).toEqual([]);
    expect(noteParagraphs("<p>Едно</p><ul><li>две</li></ul>")).toEqual(["Едно", "две"]);
    expect(noteParagraphs("само текст")).toEqual(["само текст"]);
  });
});
