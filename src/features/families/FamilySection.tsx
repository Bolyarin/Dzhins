import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Title,
  Tooltip,
} from "@mantine/core";
import { IconPencil, IconPlus } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import {
  familiesApi,
  type FamilyBrief,
  type PersonBrief,
  type PersonFamily,
  type RelativeKind,
} from "../../api/families";
import type { NameFields } from "../../api/people";
import { useFormatDate } from "../dates/dateFormat";
import { formatName, useNameFormat } from "../people/names";
import { useOpenTree } from "../trees/treeContext";
import { lifespan, relationNote, surnameFor } from "./relatives";

/** What a quick-add button asks for (see `AddRelative`). */
export interface AddRequest {
  kind: RelativeKind;
  /** For a child: the couple it goes into. */
  familyId: number | null;
  /** The surname the new relative probably has (Петров → Петрова fits the sex later). */
  surname: string;
}

interface FamilySectionProps {
  personId: number;
  /** The person's saved name (for suggesting surnames). */
  name: NameFields;
  onOpenPerson: (personId: number) => void;
  onAdd: (request: AddRequest) => void;
  onEditFamily: (familyId: number) => void;
  /** Only show the relatives (the profile), without the buttons that change them. */
  readOnly?: boolean;
}

/** Parents, siblings, partners and children of a person (spec 6.4). */
export function FamilySection({
  personId,
  name,
  onOpenPerson,
  onAdd,
  onEditFamily,
  readOnly = false,
}: FamilySectionProps) {
  const { t } = useTranslation();
  const { revision } = useOpenTree();
  const formatDate = useFormatDate();
  const [family, setFamily] = useState<PersonFamily | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    familiesApi
      .ofPerson(personId)
      .then((result) => {
        if (cancelled) return;
        setFamily(result);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [personId, revision]);

  if (error !== null) {
    return (
      <Alert color="red" role="alert">
        {errorMessage(t, error)}
      </Alert>
    );
  }
  if (!family) return <Loader size="sm" />;

  const ownSurname = name.surname;
  const add = (kind: RelativeKind, familyId: number | null = null, surname = ownSurname) =>
    onAdd({ kind, familyId, surname });
  const addButton = (kind: RelativeKind, onClick: () => void) =>
    !readOnly && (
      <Button
        key={kind}
        variant="light"
        size="xs"
        leftSection={<IconPlus size={14} />}
        onClick={onClick}
      >
        {t(`relatives.add.${kind}`)}
      </Button>
    );
  const editButton = (familyId: number) =>
    !readOnly && (
      <Tooltip label={t("relatives.editFamily")}>
        <ActionIcon
          variant="subtle"
          aria-label={t("relatives.editFamily")}
          onClick={() => onEditFamily(familyId)}
        >
          <IconPencil size={16} />
        </ActionIcon>
      </Tooltip>
    );

  return (
    <Stack gap="lg">
      {!readOnly && (
        <Text size="sm" c="dimmed">
          {t("relatives.immediateHint")}
        </Text>
      )}

      <Stack gap="xs">
        <Title order={5}>{t("relatives.parents")}</Title>
        {family.parents.length === 0 && (
          <Text size="sm" c="dimmed">
            {t("relatives.noParents")}
          </Text>
        )}
        {family.parents.map((parents) => {
          const own = parents.children.find((child) => child.person.id === personId);
          const partners = [parents.partner1, parents.partner2];
          return (
            <Paper key={parents.id} withBorder p="sm">
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Stack gap={4}>
                  {partners.map(
                    (partner, index) =>
                      partner && (
                        <Group key={partner.id} gap={6} wrap="nowrap">
                          <PersonLink person={partner} onOpen={onOpenPerson} />
                          {own && own[index === 0 ? "relation1" : "relation2"] !== "biological" && (
                            <Badge variant="light" color="grape" size="sm">
                              {t(`childRelations.${own[index === 0 ? "relation1" : "relation2"]}`)}
                            </Badge>
                          )}
                        </Group>
                      ),
                  )}
                  {!parents.partner1 && !parents.partner2 && (
                    <Text size="sm" c="dimmed">
                      {t("relatives.unknownParents")}
                    </Text>
                  )}
                  <CoupleFacts family={parents} formatDate={formatDate} />
                </Stack>
                {editButton(parents.id)}
              </Group>
            </Paper>
          );
        })}
        <Group gap="xs">
          {addButton("father", () => add("father", null, surnameFor(ownSurname, "male")))}
          {addButton("mother", () => add("mother", null, ""))}
        </Group>
      </Stack>

      <Stack gap="xs">
        <Title order={5}>{t("relatives.siblings")}</Title>
        {family.siblings.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("relatives.noSiblings")}
          </Text>
        ) : (
          <Stack gap={4}>
            {family.siblings.map(({ person, half }) => (
              <Group key={person.id} gap={6} wrap="nowrap">
                <PersonLink person={person} onOpen={onOpenPerson} />
                {half && (
                  <Badge variant="light" color="gray" size="sm">
                    {t("relatives.half", { context: person.sex })}
                  </Badge>
                )}
              </Group>
            ))}
          </Stack>
        )}
        <Group gap="xs">{addButton("sibling", () => add("sibling"))}</Group>
      </Stack>

      <Stack gap="xs">
        <Title order={5}>{t("relatives.couples")}</Title>
        {family.couples.length === 0 && (
          <Text size="sm" c="dimmed">
            {t("relatives.noCouples")}
          </Text>
        )}
        {family.couples.map((couple) => {
          const partner = couple.partner1?.id === personId ? couple.partner2 : couple.partner1;
          const partnerName = (brief: PersonBrief | null) =>
            brief ? formatShort(brief.name) : null;
          // The child's surname usually comes from the father.
          const father = [couple.partner1, couple.partner2].find((p) => p?.sex === "male");
          return (
            <Paper key={couple.id} withBorder p="sm">
              <Stack gap="xs">
                <Group justify="space-between" wrap="nowrap" align="flex-start">
                  <Stack gap={4}>
                    <Group gap={6} wrap="nowrap">
                      {partner ? (
                        <>
                          <Text size="sm">{t("relatives.with")}</Text>
                          <PersonLink person={partner} onOpen={onOpenPerson} />
                        </>
                      ) : (
                        <Text size="sm" c="dimmed">
                          {t("relatives.noPartner")}
                        </Text>
                      )}
                    </Group>
                    <CoupleFacts family={couple} formatDate={formatDate} />
                  </Stack>
                  {editButton(couple.id)}
                </Group>
                {couple.children.length > 0 && (
                  <Stack gap={4} pl="md">
                    <Text size="xs" c="dimmed">
                      {t("relatives.children")}
                    </Text>
                    {couple.children.map((child) => {
                      const note = relationNote(
                        [child.relation1, child.relation2],
                        [partnerName(couple.partner1), partnerName(couple.partner2)],
                        t,
                      );
                      return (
                        <Group key={child.person.id} gap={6} wrap="nowrap">
                          <PersonLink person={child.person} onOpen={onOpenPerson} />
                          {note && (
                            <Badge variant="light" color="grape" size="sm">
                              {note}
                            </Badge>
                          )}
                        </Group>
                      );
                    })}
                  </Stack>
                )}
                <Group gap="xs">
                  {addButton("child", () =>
                    add("child", couple.id, father ? father.name.surname : ownSurname),
                  )}
                </Group>
              </Stack>
            </Paper>
          );
        })}
        <Group gap="xs">
          {addButton("partner", () => add("partner", null, ""))}
          {family.couples.length === 0 && addButton("child", () => add("child"))}
        </Group>
      </Stack>
    </Stack>
  );
}

function formatShort(name: NameFields): string {
  return [name.given, name.surname].filter(Boolean).join(" ");
}

/** The type of the couple and the date of its first event, when there is something to say. */
function CoupleFacts({
  family,
  formatDate,
}: {
  family: FamilyBrief;
  formatDate: (value: FamilyBrief["date"]) => string;
}) {
  const { t } = useTranslation();
  const facts = [
    family.kind === "unknown" ? "" : t(`familyKinds.${family.kind}`),
    formatDate(family.date),
  ].filter(Boolean);
  if (facts.length === 0) return null;
  return (
    <Text size="xs" c="dimmed">
      {facts.join(" · ")}
    </Text>
  );
}

/** A relative's name that opens their form, with their years. */
function PersonLink({ person, onOpen }: { person: PersonBrief; onOpen: (id: number) => void }) {
  const { t } = useTranslation();
  const nameFormat = useNameFormat();
  const years = lifespan(person.birth, person.death, t);
  return (
    <Group gap={6} wrap="nowrap">
      <Anchor component="button" type="button" size="sm" onClick={() => onOpen(person.id)}>
        {formatName(person.name, nameFormat) || t("people.unnamed")}
      </Anchor>
      {years && (
        <Text size="xs" c="dimmed">
          {years}
        </Text>
      )}
    </Group>
  );
}
