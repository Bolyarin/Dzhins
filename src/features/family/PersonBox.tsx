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
 */
export function PersonBox({
  person,
  selected = false,
  central = false,
  note,
  onSelect,
  onOpen,
  onMenu,
}: PersonBoxProps) {
  const { t } = useTranslation();
  const settings = useBoxSettings();
  const nameFormat = useNameFormat();
  const name = formatName(person.name, nameFormat) || t("people.unnamed");
  const years = lifespan(person.birth, person.death, t);
  const label = [name, years].filter(Boolean).join(", ");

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
      data-selected={selected || undefined}
      data-central={central || undefined}
      data-deceased={person.deceased || undefined}
      style={{ "--box-color": settings.colors[person.sex] } as CSSProperties}
      aria-label={central ? t("familyView.centreAria", { label }) : label}
      aria-pressed={selected}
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
      {settings.photo && <PersonAvatar photo={person.photo} name={name} size={44} />}
      <div className={classes.text}>
        <Text fw={600} size="sm" lineClamp={2} className={classes.name}>
          {name}
        </Text>
        {settings.years && years && (
          <Text size="xs" c="dimmed">
            {years}
          </Text>
        )}
        {settings.birthPlace && person.birthPlace && (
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
