import { Badge, Text, UnstyledButton } from "@mantine/core";
import { IconCrosshair, IconPlus } from "@tabler/icons-react";
import type { CSSProperties, KeyboardEvent, MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { CENTRE_BADGE_COLOR } from "../../app/theme";
import type { PersonBrief } from "../../api/families";
import { PersonAvatar } from "../media/PersonAvatar";
import { formatName, useNameFormat } from "../people/names";
import { lifespan } from "../families/relatives";
import { useBoxSettings } from "./boxSettings";
import classes from "./PersonBox.module.css";

interface PersonBoxProps {
  person: PersonBrief;
  selected?: boolean;
  /** The person in the centre of the view. */
  central?: boolean;
  /** "осиновено" and the like, under the name. */
  note?: string;
  /** A smaller box for a sibling: only the name and the years. */
  small?: boolean;
  /** A half-sibling: a small box gets the mark "полу". */
  half?: boolean;
  /** The box blinks; another number starts it again. */
  blink?: number;
  onSelect: (person: PersonBrief) => void;
  /** Double click or Enter: put the person in the centre. */
  onOpen: (person: PersonBrief) => void;
  /** Right click or the context-menu key, at a point of the screen. */
  onMenu: (person: PersonBrief, point: { x: number; y: number }) => void;
}

/**
 * A person in a view (spec 6.1): profile photo, name, years and, if chosen, the birth
 * place, with a colour stripe by sex. Deceased people have a paler stripe and a "†".
 * The person in the centre has a thick frame and a badge, the selected one a tint.
 * The small box of a sibling (spec 6.10) has no photo and no birth place.
 */
export function PersonBox({
  person,
  selected = false,
  central = false,
  note,
  small = false,
  half = false,
  blink,
  onSelect,
  onOpen,
  onMenu,
}: PersonBoxProps) {
  const { t } = useTranslation();
  const settings = useBoxSettings();
  const nameFormat = useNameFormat();
  const name = formatName(person.name, nameFormat) || t("people.unnamed");
  const years =
    lifespan(person.birth, person.death, t) || (small ? t("familyView.noBirthDate") : "");
  const label = [name, years, half && t("relatives.half", { context: person.sex })]
    .filter(Boolean)
    .join(", ");

  const menuAt = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    onSelect(person);
    onMenu(person, { x: event.clientX, y: event.clientY });
  };
  const keys = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onOpen(person);
    } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      onSelect(person);
      onMenu(person, { x: box.left + 16, y: box.bottom });
    }
  };

  return (
    <UnstyledButton
      className={classes.box}
      data-person={person.id}
      data-selected={selected || undefined}
      data-central={central || undefined}
      data-small={small || undefined}
      data-deceased={person.deceased || undefined}
      style={{ "--box-color": settings.colors[person.sex] } as CSSProperties}
      aria-label={central ? t("familyView.centreAria", { label }) : label}
      aria-pressed={selected}
      title={small ? label : undefined}
      onClick={() => onSelect(person)}
      onDoubleClick={() => onOpen(person)}
      onContextMenu={menuAt}
      onKeyDown={keys}
    >
      {central && (
        <Badge
          size="sm"
          variant="filled"
          color={CENTRE_BADGE_COLOR}
          className={classes.centreBadge}
          leftSection={<IconCrosshair size={12} />}
          aria-hidden
        >
          {t("familyView.centreBadge")}
        </Badge>
      )}
      {settings.photo && !small && <PersonAvatar photo={person.photo} name={name} size={44} />}
      <div className={classes.text}>
        <Text fw={600} size={small ? "xs" : "sm"} lineClamp={2} className={classes.name}>
          {name}
        </Text>
        <div className={classes.meta}>
          {settings.years && years && (
            <Text size="xs" c="dimmed">
              {years}
            </Text>
          )}
          {half && (
            <Badge size="sm" variant="light" color="gray" aria-hidden>
              {t("familyView.halfMark")}
            </Badge>
          )}
        </div>
        {settings.birthPlace && !small && person.birthPlace && (
          <Text size="xs" c="dimmed" truncate="end" title={person.birthPlace}>
            {person.birthPlace}
          </Text>
        )}
        {note && (
          <Text size="xs" c="dimmed" fs="italic">
            {note}
          </Text>
        )}
      </div>
      {person.deceased && (
        <span className={classes.cross} aria-hidden>
          †
        </span>
      )}
      {blink !== undefined && (
        <span key={blink} className={classes.blink} data-blink={person.id} aria-hidden />
      )}
    </UnstyledButton>
  );
}

/** A dashed box that adds a missing relative: "Добави баща". */
export function EmptyBox({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <UnstyledButton className={classes.empty} onClick={onClick}>
      <IconPlus size={16} />
      <Text size="sm">{label}</Text>
    </UnstyledButton>
  );
}
