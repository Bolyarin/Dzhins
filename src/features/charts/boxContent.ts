import type { TFunction } from "i18next";
import { lifespan } from "../families/relatives";
import type { PersonClan } from "../clans/useClans";
import { boxColor, clanHex, clanLineText } from "../family/boxClans";
import type { BoxSettings } from "../family/boxSettings";
import { formatName, type NameFormat } from "../people/names";
import { BOX_WIDTH, fitText, type PlacedBox } from "./layout";

const AVATAR = 40;
const PADDING = 12;
/** An estimate of the width of a letter, as in `fitText`. */
const LETTER = 11 * 0.56;

/** A line under the name; the clan has a dot in its colour before it. */
export interface BoxLine {
  text: string;
  x: number;
  y: number;
  dot: { x: number; y: number; radius: number; color: string } | null;
}

/** What a chart box shows and where (spec 6.1), for the chart and for its export. */
export interface BoxContent {
  /** The whole name and years, for the tooltip and the label. */
  name: string;
  years: string;
  /** The name and the lines under it, shortened to fit the box. */
  nameText: string;
  lines: BoxLine[];
  textX: number;
  /** The baseline of the name. */
  firstLine: number;
  /** The round photo or silhouette, when the boxes show photos. */
  avatar: { x: number; y: number; size: number } | null;
  /** The "more" mark, towards the next generation. */
  more: { x: number; y: number };
  /** The colour of the strip at the top; null without one (by clan, nobody has it). */
  color: string | null;
}

/** Lays out a box; `marriageSign` comes before the partners ("⚭ Елена, Вера"). */
export function boxContent(
  box: PlacedBox,
  clans: readonly PersonClan[],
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
  const plain = (text: string) => ({ text: fitText(text, textWidth, 11), color: null });
  const clanLine = () => {
    const { name: clan, others } = clanLineText(clans);
    const width = textWidth - 12 - others.length * LETTER;
    return { text: fitText(clan, width, 11) + others, color: clanHex(clans[0]!.clan) };
  };
  const texts = [
    settings.years && years ? plain(years) : null,
    settings.birthPlace && person.birthPlace ? plain(person.birthPlace) : null,
    settings.clan && clans.length > 0 ? clanLine() : null,
    partners ? plain(`${marriageSign} ${partners}`) : null,
  ].filter((line) => line !== null);
  // One line more than the box has room for: all of them a little closer.
  const tight = height - texts.length * 15 < 30;
  const step = tight ? 14 : 15;
  const firstLine = height / 2 - (texts.length * step) / 2 + (tight ? 3 : 2);
  return {
    name,
    years,
    nameText: fitText(name, textWidth - (person.deceased ? 12 : 0), 13),
    lines: texts.map(({ text, color }, index) => {
      const y = firstLine + (index + 1) * step + 1;
      return color === null
        ? { text, x: textX, y, dot: null }
        : { text, x: textX + 12, y, dot: { x: textX + 4, y: y - 4, radius: 4, color } };
    }),
    textX,
    firstLine,
    avatar: settings.photo ? { x: PADDING, y: (height - AVATAR) / 2, size: AVATAR } : null,
    more:
      moreAt === "left" || moreAt === "right"
        ? { x: moreAt === "left" ? 0 : BOX_WIDTH, y: height / 2 }
        : { x: BOX_WIDTH / 2, y: moreAt === "top" ? 0 : height },
    color: boxColor(person.sex, clans, settings),
  };
}
