import type { TFunction } from "i18next";
import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { ChildRelation, PersonBrief } from "../../api/families";
import type { NameFields } from "../../api/people";
import type {
  AncestorEntry,
  DescendantReport,
  FamilyReport,
  ProfileReport,
  ReportClan,
  ReportEvent,
  ReportPerson,
} from "../../api/reports";
import { compareText } from "../../lib/collation";
import type { DateValue } from "../../lib/dates";
import { eventDateText, eventLabel } from "../people/eventText";
import { bgNeuterOrdinal } from "../relationship/kinship";

/** What the reports need from the UI: its texts, formats and the user's choices. */
export interface ReportContext {
  t: TFunction;
  formatDate: (value: DateValue | null | undefined) => string;
  /** The name as the settings show it; "" for none. */
  formatName: (name: NameFields) => string;
  /** Only the names of living people (spec 7.4). */
  hideLiving: boolean;
  treeName: string;
  /** When the report was made, formatted. */
  created: string;
  /** The profile photo as a data URL (JPEG). */
  photo?: string | null;
}

const VITAL_KINDS = ["birth", "baptism", "death", "burial"] as const;

const MUTED = "#555555";

function name(person: PersonBrief, ctx: ReportContext): string {
  return ctx.formatName(person.name) || ctx.t("people.unnamed");
}

function sexOf(person: PersonBrief): "male" | "female" | "unknown" {
  return person.sex === "male" || person.sex === "female" ? person.sex : "unknown";
}

/** Whether the details of a person go into the report. */
function shown(person: PersonBrief, ctx: ReportContext): boolean {
  return !ctx.hideLiving || person.deceased;
}

/** "1890–1960", "р. 1950", or "" (also for a living person when they are hidden). */
function years(person: PersonBrief, ctx: ReportContext): string {
  if (!shown(person, ctx)) return "";
  const year = (date: DateValue | null) => date?.start?.year ?? date?.end?.year ?? null;
  const born = year(person.birth);
  const died = year(person.death);
  if (born !== null && died !== null) return `${born}–${died}`;
  if (born !== null) return ctx.t("reports.born", { year: born });
  if (died !== null) return ctx.t("reports.died", { year: died });
  return "";
}

/** "Иван Петров (1890–1960)". */
function nameWithYears(person: PersonBrief, ctx: ReportContext): string {
  const span = years(person, ctx);
  return span ? `${name(person, ctx)} (${span})` : name(person, ctx);
}

/** "С Елена Петрова (1895–1970)"; Bulgarian says "Със" before с and з. */
function withName(person: PersonBrief, ctx: ReportContext): string {
  return withText(nameWithYears(person, ctx), ctx.t);
}

/** "С Елена Петрова", "Със Стоянка Петрова". */
export function withText(text: string, t: TFunction): string {
  const word = /^[сз]/i.test(text) ? t("reports.withLong") : t("reports.with");
  return `${word} ${text}`;
}

/** "5 март 1890, 14:30, Баня, България — учител". */
function eventText(event: ReportEvent, ctx: ReportContext): string {
  const where = [eventDateText(ctx.t, ctx.formatDate, event), event.place]
    .filter(Boolean)
    .join(", ");
  return [where, event.description].filter(Boolean).join(" — ");
}

/** "Раждане: 5 март 1890, Баня" for each event. */
function eventLines(events: ReportEvent[], ctx: ReportContext): Content[] {
  return events
    .map((event) => ({ event, text: eventText(event, ctx) }))
    .filter(({ text }) => text)
    .map(({ event, text }) => ({
      text: [{ text: `${eventLabel(ctx.t, event)}: `, color: MUTED }, text],
    }));
}

/** The birth, baptism, death and burial of a person, one line each. */
function vitalLines(person: ReportPerson, ctx: ReportContext): Content[] {
  if (!shown(person.person, ctx)) return [];
  return eventLines(
    person.events.filter((event) => (VITAL_KINDS as readonly string[]).includes(event.kind)),
    ctx,
  );
}

/** The paragraphs of a formatted note. */
export function noteParagraphs(html: string): string[] {
  if (!html.trim()) return [];
  const body = new DOMParser().parseFromString(html, "text/html").body;
  const blocks = [...body.children].map((element) => element.textContent ?? "");
  return (blocks.length > 0 ? blocks : [body.textContent ?? ""])
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function heading(text: string): Content {
  return { text, style: "heading", headlineLevel: 1 };
}

function list(items: string[], ctx: ReportContext): Content {
  return items.length > 0 ? { ul: items } : { text: ctx.t("reports.none"), color: MUTED };
}

/** A4 with the title at the top, and the tree, the date and the page at the bottom. */
function document(
  title: string,
  subtitle: string,
  content: Content[],
  ctx: ReportContext,
): TDocumentDefinitions {
  return {
    pageSize: "A4",
    pageMargins: [48, 56, 48, 56],
    info: { title, creator: ctx.t("app.name") },
    header: (page) =>
      page > 1 ? { text: title, style: "running", margin: [48, 28, 48, 0] } : null,
    footer: (page, pages) => ({
      columns: [
        { text: `${ctx.treeName} · ${ctx.created}` },
        { text: ctx.t("reports.page", { page, pages }), alignment: "right" },
      ],
      style: "running",
      margin: [48, 20, 48, 0],
    }),
    // A heading does not stay alone at the bottom of a page.
    pageBreakBefore: (node, queries) =>
      node.headlineLevel === 1 && queries.getFollowingNodesOnPage().length === 0,
    content: [
      { text: title, style: "title" },
      ...(subtitle ? [{ text: subtitle, style: "subtitle" }] : []),
      ...content,
    ],
    styles: {
      title: { fontSize: 18, bold: true, margin: [0, 0, 0, 2] },
      subtitle: { fontSize: 11, color: MUTED, margin: [0, 0, 0, 8] },
      heading: { fontSize: 12, bold: true, margin: [0, 12, 0, 4] },
      subheading: { bold: true, margin: [0, 8, 0, 2] },
      tableHeader: { bold: true, fontSize: 9, color: MUTED },
      running: { fontSize: 8, color: "#777777" },
    },
    defaultStyle: { font: "Roboto", fontSize: 10, lineHeight: 1.25 },
  };
}

/** "Желеви — наследен по бащина линия от Петър Желев (1840–1901)", "Петрови — добавен ръчно". */
function clanText({ name: clan, founder }: ReportClan, ctx: ReportContext): string {
  if (founder === null) return `${clan} — ${ctx.t("clans.manual")}`;
  // A living founder is not named when the living are hidden.
  if (!shown(founder, ctx)) return `${clan} — ${ctx.t("clans.inherited")}`;
  return `${clan} — ${ctx.t("clans.inheritedFrom")} ${nameWithYears(founder, ctx)}`;
}

/** A clan with its description under it; the text is plain and keeps its lines. */
function clanItem(clan: ReportClan, ctx: ReportContext): Content {
  const text = clanText(clan, ctx);
  if (!clan.note) return text;
  return { stack: [text, { text: clan.note, color: MUTED, margin: [0, 0, 0, 4] }] };
}

/** Everything about one person (spec 7.4, "Профил"). */
export function profileDoc(report: ProfileReport, ctx: ReportContext): TDocumentDefinitions {
  const { t } = ctx;
  const person = report.person.person;
  const title = name(person, ctx);
  const content: Content[] = [];

  if (!shown(person, ctx)) {
    content.push({ text: t("reports.livingHidden"), color: MUTED });
    return document(title, "", content, ctx);
  }

  const facts: Content[] = [];
  if (report.otherNames.length > 0) {
    facts.push(heading(t("reports.otherNames")));
    facts.push({
      ul: report.otherNames.map((other) => {
        const when = ctx.formatDate(other.date);
        const text = `${t(`person.kinds.${other.kind}`)}: ${ctx.formatName(other.name)}`;
        return when ? `${text} (${when})` : text;
      }),
    });
  }
  if (report.clans.length > 0) {
    // The inherited ones first, as in the profile.
    const clans = [...report.clans].sort(
      (a, b) =>
        Number(a.founder === null) - Number(b.founder === null) || compareText(a.name, b.name),
    );
    facts.push(heading(t("clans.title")), { ul: clans.map((clan) => clanItem(clan, ctx)) });
  }
  facts.push(heading(t("reports.events")));
  const rows = report.person.events.map((event) => [
    { text: eventLabel(ctx.t, event) },
    { text: eventDateText(t, ctx.formatDate, event) },
    { text: [event.place, event.description].filter(Boolean).join(" — ") },
  ]);
  facts.push(
    rows.length > 0
      ? {
          table: {
            headerRows: 1,
            widths: [90, 100, "*"],
            body: [
              [
                { text: t("reports.event"), style: "tableHeader" },
                { text: t("reports.date"), style: "tableHeader" },
                { text: t("reports.placeAndDescription"), style: "tableHeader" },
              ],
              ...rows,
            ],
          },
          layout: "lightHorizontalLines",
        }
      : { text: t("reports.none"), color: MUTED },
  );
  content.push(
    ctx.photo
      ? {
          columns: [
            { image: ctx.photo, width: 96 },
            { stack: facts, width: "*" },
          ],
          columnGap: 16,
        }
      : { stack: facts },
  );

  content.push(heading(t("reports.parents")));
  content.push(
    list(
      report.parents.map((parent) => nameWithYears(parent, ctx)),
      ctx,
    ),
  );
  if (report.siblings.length > 0) {
    content.push(heading(t("reports.siblings")));
    content.push(
      list(
        report.siblings.map((sibling) =>
          sibling.half
            ? `${nameWithYears(sibling.person, ctx)}, ${t(`reports.half.${sexOf(sibling.person)}`)}`
            : nameWithYears(sibling.person, ctx),
        ),
        ctx,
      ),
    );
  }

  for (const couple of report.couples) {
    content.push(
      heading(couple.partner ? withName(couple.partner, ctx) : t("reports.coupleAlone")),
    );
    if (!couple.partner || shown(couple.partner, ctx)) {
      content.push(...eventLines(couple.events, ctx));
    }
    content.push({ text: t("reports.children"), style: "subheading" });
    content.push(
      list(
        couple.children.map((child) => nameWithYears(child, ctx)),
        ctx,
      ),
    );
  }

  const note = noteParagraphs(report.note);
  if (note.length > 0) {
    content.push(heading(t("reports.note")));
    content.push(
      ...note.map((text) => ({ text, margin: [0, 0, 0, 4] as [number, number, number, number] })),
    );
  }
  if (report.sources.length > 0) {
    content.push(heading(t("reports.sources")));
    content.push({
      ol: report.sources.map((source) =>
        source.page ? `${source.title}, ${source.page}` : source.title,
      ),
    });
  }
  return document(title, years(person, ctx), content, ctx);
}

/** "Баща", "Майка" or "Родител". */
function parentLabel(parent: PersonBrief, ctx: ReportContext): string {
  return ctx.t(`reports.parent.${sexOf(parent)}`);
}

/** The relation of a child to the couple, when it is not biological: "осиновено". */
function relationText(relations: [ChildRelation, ChildRelation], ctx: ReportContext): string {
  const other = [...new Set(relations.filter((relation) => relation !== "biological"))];
  return other.map((relation) => ctx.t(`childRelations.${relation}`)).join(", ");
}

/** A couple and their children (spec 7.4, "Семеен лист"). */
export function familyDoc(report: FamilyReport, ctx: ReportContext): TDocumentDefinitions {
  const { t } = ctx;
  const subtitle = report.partners
    .map((partner) => name(partner.person.person, ctx))
    .join(` ${t("reports.and")} `);
  const content: Content[] = [];

  for (const partner of report.partners) {
    content.push(heading(nameWithYears(partner.person.person, ctx)));
    const lines = vitalLines(partner.person, ctx);
    content.push(
      ...(lines.length > 0 || !shown(partner.person.person, ctx)
        ? lines
        : [{ text: t("reports.noDates"), color: MUTED }]),
    );
    for (const parent of partner.parents) {
      content.push({
        text: [{ text: `${parentLabel(parent, ctx)}: `, color: MUTED }, nameWithYears(parent, ctx)],
      });
    }
  }

  const everyoneShown = report.partners.every((partner) => shown(partner.person.person, ctx));
  if (everyoneShown && report.events.length > 0) {
    content.push(heading(t("reports.coupleEvents")));
    content.push(...eventLines(report.events, ctx));
  }

  content.push(heading(t("reports.children")));
  if (report.children.length === 0) {
    content.push({ text: t("reports.none"), color: MUTED });
  } else {
    content.push({
      table: {
        headerRows: 1,
        widths: [18, 130, "*", 130],
        body: [
          ["", t("reports.name"), t("reports.lifeEvents"), t("reports.partners")].map((text) => ({
            text,
            style: "tableHeader",
          })),
          ...report.children.map((child, i) => {
            const relation = relationText(child.relations, ctx);
            return [
              { text: `${i + 1}.` },
              {
                text: [
                  { text: name(child.person.person, ctx), bold: true },
                  ...(relation ? [{ text: ` (${relation})`, color: MUTED }] : []),
                ],
              },
              { stack: vitalLines(child.person, ctx) },
              { stack: child.partners.map((partner) => ({ text: nameWithYears(partner, ctx) })) },
            ];
          }),
        ],
      },
      layout: "lightHorizontalLines",
    });
  }

  const note = noteParagraphs(report.note);
  if (note.length > 0) {
    content.push(heading(t("reports.note")));
    content.push(
      ...note.map((text) => ({ text, margin: [0, 0, 0, 4] as [number, number, number, number] })),
    );
  }
  return document(t("reports.titles.family"), subtitle, content, ctx);
}

/** The generation of an ahnentafel number: 1 for the person, 2 for the parents… */
export function generationOf(number: number): number {
  return Math.floor(Math.log2(number)) + 1;
}

function generationTitle(generation: number, ctx: ReportContext): string {
  if (generation <= 4) return ctx.t(`reports.generationTitles.g${generation as 1 | 2 | 3 | 4}`);
  return ctx.t("reports.generation", {
    ordinal: bgNeuterOrdinal(generation),
    number: generation,
  });
}

/** The ancestors of a person, numbered (spec 7.4, "Предци"). */
export function ancestorsDoc(entries: AncestorEntry[], ctx: ReportContext): TDocumentDefinitions {
  const first = entries[0]?.person.person;
  const title = first
    ? ctx.t("reports.titles.ancestors", { name: name(first, ctx) })
    : ctx.t("reports.kinds.ancestors");
  const content: Content[] = [];
  let generation = 0;
  for (const entry of entries) {
    const next = generationOf(entry.number);
    if (next !== generation) {
      generation = next;
      content.push(heading(generationTitle(generation, ctx)));
    }
    content.push({
      unbreakable: true,
      stack: [
        {
          columns: [
            { text: `${entry.number}.`, width: 32, bold: true },
            {
              width: "*",
              stack: [
                { text: nameWithYears(entry.person.person, ctx), bold: true },
                ...vitalLines(entry.person, ctx),
              ],
            },
          ],
        },
      ],
      margin: [0, 0, 0, 6],
    });
  }
  return document(title, "", content, ctx);
}

/** The descendants of a person, couple by couple (spec 7.4, "Потомци"). */
export function descendantsDoc(report: DescendantReport, ctx: ReportContext): TDocumentDefinitions {
  const { t } = ctx;
  const title = t("reports.titles.descendants", { name: name(report.person.person, ctx) });
  const content: Content[] = [];

  // The couples of a person stand at their level and the children one step in, so that
  // a second couple is not taken for one of the children's.
  const add = (node: DescendantReport, number: string, depth: number) => {
    const indent = Math.min(depth, 9) * 16;
    content.push({
      unbreakable: true,
      stack: [
        {
          text: [
            ...(number ? [{ text: `${number} `, bold: true }] : []),
            { text: nameWithYears(node.person.person, ctx), bold: true },
          ],
        },
        ...vitalLines(node.person, ctx),
      ],
      margin: [indent, depth === 0 ? 0 : 6, 0, 0],
    });
    let child = 0;
    for (const couple of node.couples) {
      const partner = couple.partner;
      const together = [node.person.person, ...(partner ? [partner.person] : [])].every((person) =>
        shown(person, ctx),
      );
      const marriage = together
        ? couple.events
            .map((event) => ({ event, text: eventText(event, ctx) }))
            .filter(({ text }) => text)
            .map(({ event, text }) => `${eventLabel(ctx.t, event)}: ${text}`)
        : [];
      content.push({
        text: [
          { text: "∞ ", color: MUTED },
          partner ? nameWithYears(partner.person, ctx) : t("reports.unknownPartner"),
          ...(marriage.length > 0 ? [{ text: ` — ${marriage.join("; ")}`, color: MUTED }] : []),
        ],
        margin: [indent, 3, 0, 0],
      });
      for (const kid of couple.children) {
        child += 1;
        add(kid, number ? `${number}.${child}` : `${child}`, depth + 1);
      }
    }
    if (node.hasMore) {
      content.push({ text: t("reports.more"), color: MUTED, margin: [indent, 2, 0, 0] });
    }
  };
  add(report, "", 0);
  return document(title, "", content, ctx);
}
