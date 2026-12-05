import { memo, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { PersonBrief } from "../../api/families";
import { mediaUrls } from "../../api/media";
import { lifespan } from "../families/relatives";
import { formatName, type NameFormat } from "../people/names";
import type { BoxSettings } from "../family/boxSettings";
import classes from "./Chart.module.css";
import { BOX_WIDTH, fitText, type PlacedBox } from "./layout";

interface ChartBoxProps {
  box: PlacedBox;
  height: number;
  /** Where the "more" mark goes: towards the next generation. */
  moreAt: "right" | "bottom";
  selected: boolean;
  settings: BoxSettings;
  nameFormat: NameFormat;
  onSelect: (person: PersonBrief) => void;
  onOpen: (person: PersonBrief) => void;
  onMenu: (person: PersonBrief, point: { x: number; y: number }) => void;
}

const AVATAR = 40;
const PADDING = 12;

/** A person box drawn in SVG for the charts (spec 6.1, 6.11). */
export const ChartBox = memo(function ChartBox({
  box,
  height,
  moreAt,
  selected,
  settings,
  nameFormat,
  onSelect,
  onOpen,
  onMenu,
}: ChartBoxProps) {
  const { t } = useTranslation();
  const { person } = box;
  const name = formatName(person.name, nameFormat) || t("people.unnamed");
  const years = lifespan(person.birth, person.death, t);
  const color = settings.colors[person.sex];
  const textX = settings.photo ? PADDING + AVATAR + 10 : PADDING;
  const textWidth = BOX_WIDTH - textX - PADDING - (box.hasMore && moreAt === "right" ? 10 : 0);
  const more =
    moreAt === "right" ? { x: BOX_WIDTH, y: height / 2 } : { x: BOX_WIDTH / 2, y: height };
  const partners = box.partners
    .map((partner) => partner.name.given || formatName(partner.name, nameFormat))
    .filter(Boolean)
    .join(", ");
  const lines = [
    settings.years && years ? years : "",
    settings.birthPlace ? person.birthPlace : "",
    partners ? `⚭ ${partners}` : "",
  ].filter(Boolean);
  const clipId = `clip-${box.key.replace(/[^\w-]/g, "_")}`;
  const avatarY = (height - AVATAR) / 2;
  const firstLine = height / 2 - (lines.length * 15) / 2 + 2;

  const menuAt = (event: MouseEvent<SVGGElement>) => {
    event.preventDefault();
    onSelect(person);
    onMenu(person, { x: event.clientX, y: event.clientY });
  };
  const keys = (event: KeyboardEvent<SVGGElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onOpen(person);
    } else if (event.key === " ") {
      event.preventDefault();
      onSelect(person);
    } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      onSelect(person);
      onMenu(person, { x: rect.left + 16, y: rect.bottom });
    }
  };

  return (
    <g
      transform={`translate(${box.x},${box.y})`}
      className={classes.box}
      data-selected={selected || undefined}
      role="button"
      tabIndex={0}
      aria-label={[name, years].filter(Boolean).join(", ")}
      aria-pressed={selected}
      onClick={() => onSelect(person)}
      onDoubleClick={() => onOpen(person)}
      onContextMenu={menuAt}
      onKeyDown={keys}
    >
      <title>{[name, years, person.birthPlace].filter(Boolean).join("\n")}</title>
      <rect className={classes.boxBody} width={BOX_WIDTH} height={height} rx={10} />
      <rect
        width={BOX_WIDTH - 16}
        x={8}
        height={4}
        rx={2}
        fill={color}
        opacity={person.deceased ? 0.45 : 1}
      />
      {settings.photo &&
        (person.photo ? (
          <>
            <clipPath id={clipId}>
              <circle cx={PADDING + AVATAR / 2} cy={avatarY + AVATAR / 2} r={AVATAR / 2} />
            </clipPath>
            <image
              href={mediaUrls.avatar(person.photo.key, person.photo.crop)}
              x={PADDING}
              y={avatarY}
              width={AVATAR}
              height={AVATAR}
              clipPath={`url(#${clipId})`}
              preserveAspectRatio="xMidYMid slice"
            />
          </>
        ) : (
          <g className={classes.silhouette}>
            <circle cx={PADDING + AVATAR / 2} cy={avatarY + AVATAR / 2} r={AVATAR / 2} />
            <circle cx={PADDING + AVATAR / 2} cy={avatarY + 15} r={6} className={classes.head} />
            <path d={`M${PADDING + 9},${avatarY + 33} a11,9 0 0 1 22,0`} className={classes.head} />
          </g>
        ))}
      <text x={textX} y={firstLine} className={classes.name}>
        {fitText(name, textWidth, 13)}
      </text>
      {lines.map((line, index) => (
        <text key={index} x={textX} y={firstLine + 16 + index * 15} className={classes.detail}>
          {fitText(line, textWidth, 11)}
        </text>
      ))}
      {person.deceased && (
        <text x={BOX_WIDTH - 10} y={18} className={classes.cross} textAnchor="end">
          †
        </text>
      )}
      {box.hasMore && (
        <g className={classes.more} aria-label={t("charts.more")}>
          <circle cx={more.x} cy={more.y} r={9} />
          <text x={more.x} y={more.y + 4} textAnchor="middle">
            +
          </text>
        </g>
      )}
    </g>
  );
});
