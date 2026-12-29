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
import { clansApi } from "../../api/clans";
import { errorMessage } from "../../api/errors";
import {
  CHILD_RELATIONS,
  FAMILY_KINDS,
  familiesApi,
  type ChildData,
  type ChildRelation,
  type FamilyData,
  type FamilyKind,
  type ClanInherit,
} from "../../api/families";
import { COUPLE_EVENT_KINDS } from "../../api/people";
import { placesApi } from "../../api/places";
import { ClanWarning, ConfirmDelete } from "../clans/ClanWarning";
import { useClans } from "../clans/useClans";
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
  const { index: clans } = useClans();
  const nextKey = useRef(0);
  const newKey = () => nextKey.current++;
  const [form, setForm] = useState<FormState | null>(null);
  const [customKinds, setCustomKinds] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // How many people would lose a clan by saving, while that is being asked.
  const [losing, setLosing] = useState<number | null>(null);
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

  const data = (): FamilyData => ({
    kind: form.kind,
    partner1: form.partner1,
    partner2: form.partner2,
    events: form.events.map(eventFromRow),
    children: form.children,
    note: form.note,
    citations: citationsFromRows(form.citations),
  });
  const store = () => run(async () => changed(await familiesApi.update(familyId, data())));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (nobody) return;
    setBusy(true);
    setError(null);
    try {
      const count = await clansApi.previewUpdateFamily(familyId, data());
      if (count > 0) {
        setLosing(count);
        setBusy(false);
        return;
      }
    } catch (err) {
      setError(err);
      setBusy(false);
      return;
    }
    await store();
  };

  if (losing !== null) {
    return (
      <Stack>
        <Title order={4}>{t("clans.saveTitle")}</Title>
        <Text>{t("clans.saveText")}</Text>
        <ClanWarning text={t("clans.warnLinks", { count: losing })} />
        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button
            variant="default"
            onClick={() => {
              setLosing(null);
              setError(null);
            }}
            disabled={busy}
          >
            {t("person.cancel")}
          </Button>
          <Button loading={busy} onClick={() => void store()}>
            {t("person.save")}
          </Button>
        </Group>
      </Stack>
    );
  }

  if (confirmDelete) {
    return (
      <ConfirmDelete
        title={t("family.deleteTitle")}
        text={t("family.deleteText")}
        confirmLabel={t("family.deleteConfirm")}
        preview={() => clansApi.previewDeleteFamily(familyId)}
        warning={(count) => t("clans.warnLinks", { count })}
        busy={busy}
        error={error}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void run(async () => changed(await familiesApi.delete(familyId)))}
      />
    );
  }

  const updateChild = (personId: number, change: Partial<ChildData>) =>
    update({
      children: form.children.map((child) =>
        child.personId === personId ? { ...child, ...change } : child,
      ),
    });
  // What was chosen about the clan of one father says nothing about another.
  const changePartner = (slot: 1 | 2, id: number | null) => {
    if (id === (slot === 1 ? form.partner1 : form.partner2)) return;
    update({
      [`partner${slot}`]: id,
      children: form.children.map((child) => ({ ...child, [`inherit${slot}`]: "auto" })),
    });
  };

  const relationSelect = (child: ChildData, slot: 1 | 2) => (
    <Select
      label={t("family.relationTo", { name: partnerLabel(slot) })}
      value={slot === 1 ? child.relation1 : child.relation2}
      onChange={(value) =>
        value && updateChild(child.personId, { [`relation${slot}`]: value as ChildRelation })
      }
      data={CHILD_RELATIONS.map((value) => ({ value, label: t(`childRelations.${value}`) }))}
      allowDeselect={false}
    />
  );

  /** Whether the child gets the clans of this partner; only men pass them on (spec 5.13). */
  const inheritSelect = (child: ChildData, slot: 1 | 2) => {
    const partner = slot === 1 ? form.partner1 : form.partner2;
    const relation = slot === 1 ? child.relation1 : child.relation2;
    const inherit = slot === 1 ? child.inherit1 : child.inherit2;
    if (partner === null || people.byId.get(partner)?.person.sex !== "male") return null;
    if (!clans?.clans.length && inherit === "auto") return null;
    const byBlood = relation === "biological" || relation === "unknown";
    return (
      <Select
        label={t("clans.inherits", { name: partnerLabel(slot) })}
        value={inherit}
        onChange={(value) =>
          value && updateChild(child.personId, { [`inherit${slot}`]: value as ClanInherit })
        }
        data={[
          { value: "auto", label: t(byBlood ? "clans.autoYes" : "clans.autoNo") },
          { value: "on", label: t("clans.on") },
          { value: "off", label: t("clans.off") },
        ]}
        allowDeselect={false}
      />
    );
  };

  return (
    <form onSubmit={(event) => void save(event)}>
      <Stack gap="lg">
        <Title order={4}>{t("family.title")}</Title>
        <SimpleGrid cols={2} spacing="sm">
          <PersonPicker
            label={t("family.partner1")}
            value={form.partner1}
            onChange={(id) => changePartner(1, id)}
            people={people}
            exclude={exceptSelf(form.partner1)}
          />
          <PersonPicker
            label={t("family.partner2")}
            value={form.partner2}
            onChange={(id) => changePartner(2, id)}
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
                      <Stack gap="xs">
                        {relationSelect(child, 1)}
                        {inheritSelect(child, 1)}
                      </Stack>
                      <Stack gap="xs">
                        {relationSelect(child, 2)}
                        {inheritSelect(child, 2)}
                      </Stack>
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
