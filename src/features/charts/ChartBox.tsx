import { Fragment, memo, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { PersonBrief } from "../../api/families";
import { mediaUrls } from "../../api/media";
import type { NameFormat } from "../people/names";
import type { PersonClan } from "../clans/useClans";
import { clanNames } from "../family/boxClans";
import type { BoxSettings } from "../family/boxSettings";
import { SelectionMark } from "../selection/SelectionMark";
import { boxContent } from "./boxContent";
import { CentreBadge } from "./CentreBadge";
import classes from "./Chart.module.css";
import { BOX_WIDTH, centreFrame, type PlacedBox } from "./layout";

interface ChartBoxProps {
  box: PlacedBox;
  clans: readonly PersonClan[] | undefined;
  selected: boolean;
  /** Among the chosen people (spec 4.4). */
  chosen: boolean;
  /** The person in the centre of the chart. */
  central: boolean;
  settings: BoxSettings;
  nameFormat: NameFormat;
  /** Ctrl+click or Ctrl+Space: into the chosen people or out of them. */
  onChoose: (person: PersonBrief) => void;
  onSelect: (person: PersonBrief) => void;
  onOpen: (person: PersonBrief) => void;
  onMenu: (person: PersonBrief, point: { x: number; y: number }) => void;
}

const NO_CLANS: readonly PersonClan[] = [];

/** A person box drawn in SVG for the charts (spec 6.1, 6.11). */
export const ChartBox = memo(function ChartBox({
  box,
  clans = NO_CLANS,
  selected,
  chosen,
  central,
  settings,
  nameFormat,
  onChoose,
  onSelect,
  onOpen,
  onMenu,
}: ChartBoxProps) {
  const { t } = useTranslation();
  const { person, height } = box;
  const { name, years, nameText, lines, textX, firstLine, avatar, more, color } = boxContent(
    box,
    clans,
    settings,
    nameFormat,
    t,
  );
  const label = [name, years].filter(Boolean).join(", ");
  const boxLabel = central ? t("familyView.centreAria", { label }) : label;
  const clipId = `clip-${box.key.replace(/[^\w-]/g, "_")}`;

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
      if (event.ctrlKey) onChoose(person);
      else onSelect(person);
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
      data-central={central || undefined}
      role="button"
      tabIndex={0}
      aria-label={chosen ? t("selection.chosenAria", { label: boxLabel }) : boxLabel}
      aria-pressed={selected}
      onClick={(event) => (event.ctrlKey ? onChoose(person) : onSelect(person))}
      onDoubleClick={(event) => {
        if (!event.ctrlKey) onOpen(person);
      }}
      onContextMenu={menuAt}
      onKeyDown={keys}
    >
      <title>
        {[name, years, person.birthPlace, ...clanNames(clans, settings)].filter(Boolean).join("\n")}
      </title>
      {central && <rect {...centreFrame(height)} className={classes.centreFrame} />}
      <rect className={classes.boxBody} width={BOX_WIDTH} height={height} rx={10} />
      {color !== null && (
        <rect
          width={BOX_WIDTH - 16}
          x={8}
          height={4}
          rx={2}
          fill={color}
          opacity={person.deceased ? 0.45 : 1}
        />
      )}
      {avatar &&
        (person.photo ? (
          <>
            <clipPath id={clipId}>
              <circle
                cx={avatar.x + avatar.size / 2}
                cy={avatar.y + avatar.size / 2}
                r={avatar.size / 2}
              />
            </clipPath>
            <image
              href={mediaUrls.avatar(person.photo.key, person.photo.crop)}
              x={avatar.x}
              y={avatar.y}
              width={avatar.size}
              height={avatar.size}
              clipPath={`url(#${clipId})`}
              preserveAspectRatio="xMidYMid slice"
            />
          </>
        ) : (
          <g className={classes.silhouette}>
            <circle
              cx={avatar.x + avatar.size / 2}
              cy={avatar.y + avatar.size / 2}
              r={avatar.size / 2}
            />
            <circle
              cx={avatar.x + avatar.size / 2}
              cy={avatar.y + 15}
              r={6}
              className={classes.head}
            />
            <path
              d={`M${avatar.x + 9},${avatar.y + 33} a11,9 0 0 1 22,0`}
              className={classes.head}
            />
          </g>
        ))}
      <text x={textX} y={firstLine} className={classes.name}>
        {nameText}
      </text>
      {lines.map((line, index) => (
        <Fragment key={index}>
          {line.dot && (
            <circle
              cx={line.dot.x}
              cy={line.dot.y}
              r={line.dot.radius}
              fill={line.dot.color}
              className={classes.clanDot}
            />
          )}
          <text x={line.x} y={line.y} className={classes.detail}>
            {line.text}
          </text>
        </Fragment>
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
      {central && <CentreBadge x={12} y={-9} />}
      {chosen && <SelectionMark x={BOX_WIDTH - 2} y={0} />}
    </g>
  );
});
