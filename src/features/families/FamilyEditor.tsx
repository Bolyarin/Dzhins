import {
  ActionIcon,
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Title,
  Tooltip,
} from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import {
  CHILD_RELATIONS,
  FAMILY_KINDS,
  familiesApi,
  type ChildData,
  type ChildRelation,
  type FamilyKind,
} from "../../api/families";
import { COUPLE_EVENT_KINDS } from "../../api/people";
import { placesApi } from "../../api/places";
import { useFormatDate } from "../dates/dateFormat";
import { eventFromRow, eventToRow, type EventRow } from "../people/eventRows";
import { EventsEditor } from "../people/EventsEditor";
import { MediaStrip } from "../media/MediaStrip";
import { NoteEditor } from "../notes/NoteEditor";
import { CitationsEditor } from "../sources/CitationsEditor";
import { citationsFromRows, citationToRow, type CitationRow } from "../sources/citationRows";
import { useSourceIndex } from "../sources/useSourceIndex";
import { PersonPicker } from "../people/PersonPicker";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { usePlaceIndex } from "../places/usePlaceIndex";
import { useOpenTree } from "../trees/treeContext";

interface FamilyEditorProps {
  familyId: number;
  onDone: () => void;
}

interface FormState {
  kind: FamilyKind;
  partner1: number | null;
  partner2: number | null;
  events: EventRow[];
  children: ChildData[];
  note: string;
  citations: CitationRow[];
}

/** The form of a couple: partners, type, events, children (spec 5.6, 6.4). */
export function FamilyEditor({ familyId, onDone }: FamilyEditorProps) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const formatDate = useFormatDate();
  const people = usePeopleIndex();
  const { index: places } = usePlaceIndex();
  const { index: sources } = useSourceIndex();
  const nextKey = useRef(0);
  const newKey = () => nextKey.current++;
  const [form, setForm] = useState<FormState | null>(null);
  const [customKinds, setCustomKinds] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [adding, setAdding] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    familiesApi
      .get(familyId)
      .then((family) => {
        if (cancelled) return;
        setForm({
          kind: family.kind,
          partner1: family.partner1,
          partner2: family.partner2,
          events: family.events.map((event) => eventToRow(event, newKey, formatDate)),
          children: family.children,
          note: family.note,
          citations: family.citations.map((citation) =>
            citationToRow(citation, newKey(), formatDate),
          ),
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    placesApi
      .customEventKinds()
      .then((kinds) => {
        if (!cancelled) setCustomKinds(kinds);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // Load once per family.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyId]);

  // Nobody can be in the family twice.
  const taken = useMemo(
    () =>
      new Set(
        form
          ? [form.partner1, form.partner2, ...form.children.map((c) => c.personId)].filter(
              (id): id is number => id !== null,
            )
          : [],
      ),
    [form],
  );

  if (!form || !people || !places || !sources) {
    return error ? (
      <Alert color="red" role="alert">
        {errorMessage(t, error)}
      </Alert>
    ) : (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  const update = (change: Partial<FormState>) =>
    setForm((current) => current && { ...current, ...change });
  const nameOf = (id: number | null) => (id === null ? null : (people.byId.get(id)?.name ?? null));
  const partnerLabel = (slot: 1 | 2) =>
    nameOf(slot === 1 ? form.partner1 : form.partner2) ?? t(`family.partner${slot}`);
  const exceptSelf = (id: number | null) => new Set([...taken].filter((other) => other !== id));
  const nobody = form.partner1 === null && form.partner2 === null && form.children.length < 2;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (nobody) return;
    void run(async () => {
      changed(
        await familiesApi.update(familyId, {
          kind: form.kind,
          partner1: form.partner1,
          partner2: form.partner2,
          events: form.events.map(eventFromRow),
          children: form.children,
          note: form.note,
          citations: citationsFromRows(form.citations),
        }),
      );
    });
  };

  if (confirmDelete) {
    return (
      <Stack>
        <Title order={4}>{t("family.deleteTitle")}</Title>
        <Text>{t("family.deleteText")}</Text>
        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setConfirmDelete(false)} disabled={busy}>
            {t("person.cancel")}
          </Button>
          <Button
            color="red"
            loading={busy}
            onClick={() => void run(async () => changed(await familiesApi.delete(familyId)))}
          >
            {t("family.deleteConfirm")}
          </Button>
        </Group>
      </Stack>
    );
  }

  const relationSelect = (child: ChildData, slot: 1 | 2) => (
    <Select
      label={t("family.relationTo", { name: partnerLabel(slot) })}
      value={slot === 1 ? child.relation1 : child.relation2}
      onChange={(value) =>
        value &&
        update({
          children: form.children.map((other) =>
            other.personId === child.personId
              ? { ...other, [slot === 1 ? "relation1" : "relation2"]: value as ChildRelation }
              : other,
          ),
        })
      }
      data={CHILD_RELATIONS.map((value) => ({ value, label: t(`childRelations.${value}`) }))}
      allowDeselect={false}
    />
  );

  return (
    <form onSubmit={save}>
      <Stack gap="lg">
        <Title order={4}>{t("family.title")}</Title>
        <SimpleGrid cols={2} spacing="sm">
          <PersonPicker
            label={t("family.partner1")}
            value={form.partner1}
            onChange={(partner1) => update({ partner1 })}
            people={people}
            exclude={exceptSelf(form.partner1)}
          />
          <PersonPicker
            label={t("family.partner2")}
            value={form.partner2}
            onChange={(partner2) => update({ partner2 })}
            people={people}
            exclude={exceptSelf(form.partner2)}
          />
        </SimpleGrid>
        <Select
          label={t("family.kind")}
          value={form.kind}
          onChange={(value) => value && update({ kind: value as FamilyKind })}
          data={FAMILY_KINDS.map((value) => ({ value, label: t(`familyKinds.${value}`) }))}
          allowDeselect={false}
          w={260}
        />

        <Stack gap="xs">
          <Title order={5}>{t("family.events")}</Title>
          <EventsEditor
            rows={form.events}
            onChange={(events) => update({ events })}
            places={places}
            sources={sources}
            kinds={COUPLE_EVENT_KINDS}
            customKinds={customKinds}
            newKey={newKey}
          />
        </Stack>

        <Stack gap="xs">
          <Title order={5}>{t("family.children")}</Title>
          {form.children.length === 0 && (
            <Text size="sm" c="dimmed">
              {t("family.noChildren")}
            </Text>
          )}
          {form.children.map((child) => {
            const option = people.byId.get(child.personId);
            const name = option?.name ?? t("people.unnamed");
            return (
              <Paper key={child.personId} withBorder p="sm" role="group" aria-label={name}>
                <Group justify="space-between" align="flex-start" wrap="nowrap">
                  <Stack gap="xs" style={{ flex: 1 }}>
                    <Text size="sm" fw={500}>
                      {name}
                      {option?.years && (
                        <Text span size="xs" c="dimmed" ml={6}>
                          {option.years}
                        </Text>
                      )}
                    </Text>
                    <SimpleGrid cols={2} spacing="sm">
                      {relationSelect(child, 1)}
                      {relationSelect(child, 2)}
                    </SimpleGrid>
                  </Stack>
                  <Tooltip label={t("family.removeChild", { name })}>
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label={t("family.removeChild", { name })}
                      onClick={() =>
                        update({
                          children: form.children.filter((c) => c.personId !== child.personId),
                        })
                      }
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
              </Paper>
            );
          })}
          <PersonPicker
            label={t("family.addChild")}
            value={adding}
            onChange={(personId) => {
              if (personId === null) return setAdding(null);
              setAdding(null);
              update({
                children: [
                  ...form.children,
                  {
                    personId,
                    relation1: "biological",
                    relation2: "biological",
                    inherit1: "auto",
                    inherit2: "auto",
                  },
                ],
              });
            }}
            people={people}
            exclude={taken}
          />
        </Stack>

        <NoteEditor
          label={t("notes.title")}
          value={form.note}
          onChange={(note) => update({ note })}
        />
        <Stack gap="xs">
          <Title order={5}>{t("media.title")}</Title>
          <MediaStrip
            owner={{ family: familyId }}
            label={
              [nameOf(form.partner1), nameOf(form.partner2)]
                .filter(Boolean)
                .join(t("relatives.and")) || t("people.unnamed")
            }
          />
        </Stack>
        <Stack gap="xs">
          <Title order={5}>{t("citations.ofFamily")}</Title>
          <CitationsEditor
            rows={form.citations}
            onChange={(citations) => update({ citations })}
            sources={sources}
            newKey={newKey}
          />
        </Stack>

        {nobody && (
          <Text size="sm" c="orange">
            {t("family.needsSomeone")}
          </Text>
        )}
        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}

        <Group justify="space-between">
          <Button
            variant="subtle"
            color="red"
            leftSection={<IconTrash size={16} />}
            onClick={() => setConfirmDelete(true)}
            disabled={busy}
          >
            {t("family.delete")}
          </Button>
          <Group>
            <Button variant="default" onClick={onDone} disabled={busy}>
              {t("family.back")}
            </Button>
            <Button type="submit" loading={busy} disabled={nobody}>
              {t("person.save")}
            </Button>
          </Group>
        </Group>
      </Stack>
    </form>
  );
}
