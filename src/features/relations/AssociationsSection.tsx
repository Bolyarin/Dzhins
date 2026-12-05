import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  CloseButton,
  Group,
  Loader,
  Modal,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconPencil, IconPlus } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage } from "../../api/errors";
import type { PersonBrief } from "../../api/families";
import { mediaApi, type LinkInfo } from "../../api/media";
import {
  ASSOCIATION_ROLES,
  relationsApi,
  type Association,
  type AssociationData,
  type AssociationRole,
} from "../../api/relations";
import { useFormatDate } from "../dates/dateFormat";
import { linkLabel } from "../media/linkLabels";
import { formatName, useNameFormat } from "../people/names";
import { PersonPicker } from "../people/PersonPicker";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { useOpenTree } from "../trees/treeContext";

/** What the form is open for: a new relation, or one of the person's own. */
type Editing = { kind: "new" } | { kind: "edit"; association: Association };

/** The "Други връзки" of a profile, both ways (spec 5.7, 6.6). */
export function AssociationsSection({ personId }: { personId: number }) {
  const { t } = useTranslation();
  const { revision, changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const [associations, setAssociations] = useState<Association[] | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);

  useEffect(() => {
    let cancelled = false;
    relationsApi
      .associations(personId)
      .then((list) => {
        if (!cancelled) setAssociations(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [personId, revision]);

  const name = (person: PersonBrief) => formatName(person.name, nameFormat) || t("people.unnamed");
  /** "кръстник", "кума"…: what the associate is, in their sex. */
  const roleWord = (association: Association) => {
    if (association.role === "other") return association.customRole;
    const sex = association.associate.sex;
    return t(
      `relations.roleOf.${association.role}.${sex === "male" || sex === "female" ? sex : "unknown"}`,
    );
  };
  const eventText = (association: Association) => {
    const event = association.event;
    if (!event) return "";
    const kind =
      event.kind === "other" && event.customKind ? event.customKind : t(`eventKinds.${event.kind}`);
    return [kind, formatDate(event.date)].filter(Boolean).join(", ");
  };

  const remove = async (association: Association) => {
    try {
      changed(await relationsApi.deleteAssociation(association.id));
    } catch (err) {
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 });
    }
  };

  return (
    <Stack gap="sm">
      {associations === null ? (
        <Loader size="sm" />
      ) : associations.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("relations.none")}
        </Text>
      ) : (
        <Stack gap={4} role="list" aria-label={t("relations.title")}>
          {associations.map((association) => {
            const own = association.personId === personId;
            const other = own ? association.associate : association.person;
            const link = (
              <Anchor component={Link} to={`/people/${other.id}`} size="sm">
                {name(other)}
              </Anchor>
            );
            const event = eventText(association);
            return (
              <Group key={association.id} justify="space-between" wrap="nowrap" role="listitem">
                <Text size="sm">
                  {own ? (
                    <>
                      {link} — {roleWord(association)}
                    </>
                  ) : (
                    <>
                      {t("relations.reverse", { role: roleWord(association) })} {link}
                    </>
                  )}
                  {event && (
                    <Text span size="sm" c="dimmed">
                      {" "}
                      · {event}
                    </Text>
                  )}
                </Text>
                <Group gap={4} wrap="nowrap">
                  {own && (
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      aria-label={t("relations.change", { name: name(other) })}
                      onClick={() => setEditing({ kind: "edit", association })}
                    >
                      <IconPencil size={16} />
                    </ActionIcon>
                  )}
                  <CloseButton
                    aria-label={t("relations.remove", { name: name(other) })}
                    onClick={() => void remove(association)}
                  />
                </Group>
              </Group>
            );
          })}
        </Stack>
      )}
      <Group>
        <Button
          variant="light"
          size="xs"
          leftSection={<IconPlus size={14} />}
          onClick={() => setEditing({ kind: "new" })}
        >
          {t("relations.add")}
        </Button>
      </Group>

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.kind === "edit" ? t("relations.editTitle") : t("relations.addTitle")}
      >
        {editing && (
          <AssociationForm
            personId={personId}
            association={editing.kind === "edit" ? editing.association : null}
            onDone={() => setEditing(null)}
          />
        )}
      </Modal>
    </Stack>
  );
}

function AssociationForm({
  personId,
  association,
  onDone,
}: {
  personId: number;
  association: Association | null;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const people = usePeopleIndex();
  const [role, setRole] = useState<AssociationRole>(association?.role ?? "godparent");
  const [customRole, setCustomRole] = useState(association?.customRole ?? "");
  const [associateId, setAssociateId] = useState<number | null>(association?.associateId ?? null);
  const [eventId, setEventId] = useState<number | null>(association?.eventId ?? null);
  const [events, setEvents] = useState<LinkInfo[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    mediaApi
      .linkTargets(personId)
      .then((targets) => {
        if (!cancelled) setEvents(targets.filter((target) => "event" in target.owner));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [personId]);

  const missingPerson = associateId === null;
  const missingRole = role === "other" && !customRole.trim();

  const save = async () => {
    setTried(true);
    if (associateId === null || missingRole) return;
    const data: AssociationData = { personId, associateId, role, customRole, eventId };
    setBusy(true);
    setError(null);
    try {
      if (association) {
        changed(await relationsApi.updateAssociation(association.id, data));
      } else {
        changed((await relationsApi.addAssociation(data)).history);
      }
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const eventOptions = events.flatMap((info) =>
    "event" in info.owner
      ? [
          {
            value: String(info.owner.event),
            label: linkLabel(info, t, nameFormat, formatDate).text,
          },
        ]
      : [],
  );

  return (
    <Stack>
      {error !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      )}
      <Select
        label={t("relations.role")}
        data={ASSOCIATION_ROLES.map((value) => ({ value, label: t(`relations.roles.${value}`) }))}
        value={role}
        onChange={(value) => value && setRole(value as AssociationRole)}
        allowDeselect={false}
      />
      {role === "other" && (
        <TextInput
          label={t("relations.customRole")}
          value={customRole}
          onChange={(event) => setCustomRole(event.currentTarget.value)}
          error={tried && missingRole ? t("relations.customRoleRequired") : undefined}
          maxLength={200}
        />
      )}
      {people ? (
        <PersonPicker
          label={t("relations.person")}
          value={associateId}
          onChange={setAssociateId}
          people={people}
          exclude={new Set([personId])}
          error={tried && missingPerson ? t("relations.personRequired") : undefined}
        />
      ) : (
        <Loader size="sm" />
      )}
      <Select
        label={t("relations.event")}
        description={t("relations.eventHint")}
        placeholder={t("relations.noEvent")}
        data={eventOptions}
        value={eventId === null ? null : String(eventId)}
        onChange={(value) => setEventId(value === null ? null : Number(value))}
        clearable
      />
      <Group justify="flex-end">
        <Button variant="default" onClick={onDone}>
          {t("relations.cancel")}
        </Button>
        <Button onClick={() => void save()} loading={busy}>
          {t("relations.save")}
        </Button>
      </Group>
    </Stack>
  );
}
