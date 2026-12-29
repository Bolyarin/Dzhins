import type { TFunction } from "i18next";
import { lifespan } from "../families/relatives";
import type { BoxSettings } from "../family/boxSettings";
import { formatName, type NameFormat } from "../people/names";
import { BOX_WIDTH, fitText, type PlacedBox } from "./layout";

const AVATAR = 40;
const PADDING = 12;

/** What a chart box shows and where (spec 6.1), for the chart and for its export. */
export interface BoxContent {
  /** The whole name and years, for the tooltip and the label. */
  name: string;
  years: string;
  /** The name and the lines under it, shortened to fit the box. */
  nameText: string;
  lines: string[];
  textX: number;
  /** The baseline of the name; each line under it is 15 lower (the first 16). */
  firstLine: number;
  /** The round photo or silhouette, when the boxes show photos. */
  avatar: { x: number; y: number; size: number } | null;
  /** The "more" mark, towards the next generation. */
  more: { x: number; y: number };
  /** The colour of the strip at the top (by sex). */
  color: string;
}

/** Lays out a box; `marriageSign` comes before the partners ("⚭ Елена, Вера"). */
export function boxContent(
  box: PlacedBox,
  settings: BoxSettings,
  nameFormat: NameFormat,
  t: TFunction,
  marriageSign = "⚭",
): BoxContent {
  const { person, height, moreAt } = box;
  const name = formatName(person.name, nameFormat) || t("people.unnamed");
  const years = lifespan(person.birth, person.death, t);
  const textX = settings.photo ? PADDING + AVATAR + 10 : PADDING;
  const textWidth = BOX_WIDTH - textX - PADDING - (box.hasMore && moreAt === "right" ? 10 : 0);
  const partners = box.partners
    .map((partner) => partner.name.given || formatName(partner.name, nameFormat))
    .filter(Boolean)
    .join(", ");
  const lines = [
    settings.years && years ? years : "",
    settings.birthPlace ? person.birthPlace : "",
    partners ? `${marriageSign} ${partners}` : "",
  ].filter(Boolean);
  return {
    name,
    years,
    nameText: fitText(name, textWidth, 13),
    lines: lines.map((line) => fitText(line, textWidth, 11)),
    textX,
    firstLine: height / 2 - (lines.length * 15) / 2 + 2,
    avatar: settings.photo ? { x: PADDING, y: (height - AVATAR) / 2, size: AVATAR } : null,
    more:
      moreAt === "left" || moreAt === "right"
        ? { x: moreAt === "left" ? 0 : BOX_WIDTH, y: height / 2 }
        : { x: BOX_WIDTH / 2, y: moreAt === "top" ? 0 : height },
    color: settings.colors[person.sex],
  };
}
