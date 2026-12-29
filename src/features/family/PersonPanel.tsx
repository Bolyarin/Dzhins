import {
  Anchor,
  Badge,
  Button,
  Center,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { IconCrosshair, IconPencil, IconUser } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { familiesApi, type PersonFamily } from "../../api/families";
import { ClanButton } from "../clans/ClanButton";
import type { ClanIndex } from "../clans/useClans";
import { useFormatDate } from "../dates/dateFormat";
import { lifespan } from "../families/relatives";
import { PersonAvatar } from "../media/PersonAvatar";
import { eventDateText } from "../people/eventText";
import { formatName, useNameFormat } from "../people/names";
import { useOpenTree } from "../trees/treeContext";
import classes from "./FamilyView.module.css";

interface PersonPanelProps {
  personId: number;
  isMain: boolean;
  onSelect: (personId: number) => void;
  /** The person in the centre right now (no "Centre" button for them). */
  centred: number | null;
  onCentre: (personId: number) => void;
  onEdit: (personId: number) => void;
  /** Null while loading, and when loading failed: no clans are shown then. */
  clans: ClanIndex | null;
}

/** The person chosen in the family view, at the side (spec 6.10). */
export function PersonPanel({
  personId,
  isMain,
  centred,
  onSelect,
  onCentre,
  onEdit,
  clans,
}: PersonPanelProps) {
  const { t } = useTranslation();
  const { revision } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const [family, setFamily] = useState<PersonFamily | null>(null);

  useEffect(() => {
    let cancelled = false;
    familiesApi
      .ofPerson(personId)
      .then((loaded) => {
        if (!cancelled) setFamily(loaded);
      })
      // The chart shows its own error; the panel just stays empty.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [personId, revision]);

  if (!family || family.person.id !== personId) {
    return (
      <Paper withBorder className={classes.panel}>
        <Center h={160}>
          <Loader size="sm" />
        </Center>
      </Paper>
    );
  }

  const person = family.person;
  const name = formatName(person.name, nameFormat) || t("people.unnamed");
  const birthDate = eventDateText(
    t,
    formatDate,
    { date: person.birth, time: person.birthTime, registered: person.birthRegistered },
    true,
  );
  const birth = [birthDate, person.birthPlace].filter(Boolean).join(", ");
  const death = formatDate(person.death, true);
  const held = clans?.of(person.id) ?? [];

  return (
    <Paper withBorder className={classes.panel} role="complementary" aria-label={name}>
      <Stack gap="sm">
        <Group gap="sm" wrap="nowrap">
          <PersonAvatar photo={person.photo} name={name} size={64} />
          <Stack gap={2} miw={0}>
            <Title order={4} lineClamp={2}>
              {name}
            </Title>
            <Text size="sm" c="dimmed">
              {[
                lifespan(person.birth, person.death, t),
                person.sex === "unknown" ? "" : t(`sex.${person.sex}`),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            {isMain && (
              <Badge size="xs" variant="light">
                {t("familyView.isMain")}
              </Badge>
            )}
          </Stack>
        </Group>

        {(birth || death || person.deceased) && (
          <Stack gap={2}>
            {birth && (
              <Text size="sm">
                <Text span c="dimmed">
                  {t("familyView.born")}:{" "}
                </Text>
                {birth}
              </Text>
            )}
            {death ? (
              <Text size="sm">
                <Text span c="dimmed">
                  {t("familyView.died")}:{" "}
                </Text>
                {death}
              </Text>
            ) : (
              person.deceased && (
                <Text size="sm" c="dimmed">
                  {t("familyView.deceased")}
                </Text>
              )
            )}
          </Stack>
        )}

        {held.length > 0 && (
          <Group gap={4} role="group" aria-label={t("clans.title")}>
            {held.map((item) => (
              // Another person: a panel left open does not stay for them.
              <ClanButton key={`${person.id}:${item.clan.id}`} item={item} />
            ))}
          </Group>
        )}

        <Group gap="xs">
          {person.id !== centred && (
            <Button
              size="xs"
              variant="default"
              leftSection={<IconCrosshair size={14} />}
              onClick={() => onCentre(person.id)}
            >
              {t("familyView.centre")}
            </Button>
          )}
          <Button
            size="xs"
            variant="default"
            leftSection={<IconUser size={14} />}
            component={Link}
            to={`/people/${person.id}`}
          >
            {t("familyView.profileShort")}
          </Button>
          <Button
            size="xs"
            variant="default"
            leftSection={<IconPencil size={14} />}
            onClick={() => onEdit(person.id)}
          >
            {t("familyView.edit")}
          </Button>
        </Group>

        <Stack gap={4}>
          <Text fw={600} size="sm">
            {t("relatives.siblings")}
          </Text>
          {family.siblings.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("relatives.noSiblings")}
            </Text>
          ) : (
            family.siblings.map((sibling) => (
              <Group key={sibling.person.id} gap={6} wrap="nowrap">
                <UnstyledButton
                  onClick={() => onSelect(sibling.person.id)}
                  onDoubleClick={() => onCentre(sibling.person.id)}
                >
                  <Anchor component="span" size="sm">
                    {formatName(sibling.person.name, nameFormat) || t("people.unnamed")}
                  </Anchor>
                </UnstyledButton>
                <Text size="xs" c="dimmed">
                  {[
                    lifespan(sibling.person.birth, sibling.person.death, t),
                    sibling.half ? t("relatives.half", { context: sibling.person.sex }) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </Group>
            ))
          )}
        </Stack>
      </Stack>
    </Paper>
  );
}
