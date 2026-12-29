import { memo, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { PersonBrief } from "../../api/families";
import { lifespan } from "../families/relatives";
import { formatName, type NameFormat } from "../people/names";
import type { PersonClan } from "../clans/useClans";
import { boxColor, clanNames } from "../family/boxClans";
import type { BoxSettings } from "../family/boxSettings";
import { SelectionMark } from "../selection/SelectionMark";
import classes from "./Chart.module.css";
import { fanMark, fanTextWidth, type FanPlace as Place } from "./fan";
import { fitText } from "./layout";

interface FanPlaceProps {
  place: Place;
  clans: readonly PersonClan[] | undefined;
  selected: boolean;
  /** Among the chosen people (spec 4.4). */
  chosen: boolean;
  settings: BoxSettings;
  nameFormat: NameFormat;
  /** Ctrl+click or Ctrl+Space: into the chosen people or out of them. */
  onChoose: (person: PersonBrief) => void;
  onSelect: (person: PersonBrief) => void;
  onOpen: (person: PersonBrief) => void;
  onMenu: (person: PersonBrief, point: { x: number; y: number }) => void;
}

const NO_CLANS: readonly PersonClan[] = [];

/** A person (or an empty place) on the fan chart (spec 6.12). */
export const FanPlace = memo(function FanPlace({
  place,
  clans = NO_CLANS,
  selected,
  chosen,
  settings,
  nameFormat,
  onChoose,
  onSelect,
  onOpen,
  onMenu,
}: FanPlaceProps) {
  const { t } = useTranslation();
  const { person } = place;
  if (!person) return <path d={place.path} className={classes.fanEmpty} aria-hidden />;

  const name = formatName(person.name, nameFormat) || t("people.unnamed");
  const years = lifespan(person.birth, person.death, t);
  const label = [name, years].filter(Boolean).join(", ");
  const color = boxColor(person.sex, clans, settings);
  const central = place.ring === 0;
  const boxLabel = central ? t("familyView.centreAria", { label }) : label;
  const width = fanTextWidth(place);
  const nameSize = central ? 14 : 12;
  const texts =
    place.lines >= 2 && years
      ? [
          { text: fitText(name, width, nameSize), className: classes.name, dy: -4 },
          { text: fitText(years, width, 11), className: classes.detail, dy: 11 },
        ]
      : place.lines >= 1
        ? [{ text: fitText(name, width, nameSize), className: classes.name, dy: 4 }]
        : [];
  const rotate = place.text.kind === "centre" ? 0 : place.text.rotate;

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
      onMenu(person, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    }
  };

  return (
    <g
      className={classes.fanPlace}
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
      <path d={place.path} className={classes.fanBack} />
      <path
        d={place.path}
        className={classes.fanBody}
        data-plain={color === null || undefined}
        fill={color ?? undefined}
        fillOpacity={color === null ? undefined : person.deceased ? 0.16 : 0.32}
      />
      <g transform={`translate(${place.x},${place.y}) rotate(${rotate})`}>
        {texts.map((line) => (
          <text key={line.dy} y={line.dy} textAnchor="middle" className={line.className}>
            {line.text}
          </text>
        ))}
      </g>
      {place.hasMore && (
        <g className={classes.more} aria-label={t("charts.more")}>
          <circle cx={place.more.x} cy={place.more.y} r={7} />
          <text x={place.more.x} y={place.more.y + 4} textAnchor="middle">
            +
          </text>
        </g>
      )}
      {chosen && <SelectionMark {...fanMark(place)} />}
    </g>
  );
});
