import {
  ActionIcon,
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Modal,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import {
  LIVING_STATUSES,
  MAX_NAME_PART_CHARS,
  OTHER_NAME_KINDS,
  PERSON_EVENT_KINDS,
  SEXES,
  emptyName,
  peopleApi,
  type NameFields,
  type OtherName,
  type OtherNameKind,
  type PersonData,
} from "../../api/people";
import { placesApi } from "../../api/places";
import { DateInput } from "../dates/DateInput";
import { AddRelative } from "../families/AddRelative";
import { FamilyEditor } from "../families/FamilyEditor";
import { FamilySection, type AddRequest } from "../families/FamilySection";
import { dateToText, textToDate, useFormatDate } from "../dates/dateFormat";
import type { PlaceIndex } from "../places/placeIndex";
import { usePlaceIndex } from "../places/usePlaceIndex";
import { useOpenTree } from "../trees/treeContext";
import { NoteEditor } from "../notes/NoteEditor";
import { CitationsEditor, CitationsToggle } from "../sources/CitationsEditor";
import { citationsFromRows, citationToRow, type CitationRow } from "../sources/citationRows";
import { buildSourceIndex, useSourceIndex, type SourceIndex } from "../sources/useSourceIndex";
import { eventFromRow, eventToRow, type EventRow } from "./eventRows";
import { EventsEditor } from "./EventsEditor";
import { formatName, useNameFormat } from "./names";

export type EditorTab = "data" | "family";

interface PersonEditorProps {
  opened: boolean;
  /** The person to edit, or null to add a new one. */
  personId: number | null;
  /** The tab to start on. */
  tab?: EditorTab;
  onClose: () => void;
  /** Opens another person (a relative clicked in the family section). */
  onOpenPerson: (personId: number) => void;
}

/**
 * The form for adding and editing a person: sex, living or deceased, names and events,
 * and the family section with the relatives (spec 6.4).
 */
export function PersonEditor({
  opened,
  personId,
  tab = "data",
  onClose,
  onOpenPerson,
}: PersonEditorProps) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="xl"
      closeOnClickOutside={false}
      title={personId === null ? t("person.newTitle") : t("person.editTitle")}
    >
      {opened && (
        <EditorBody
          key={personId ?? "new"}
          personId={personId}
          initialTab={tab}
          onClose={onClose}
          onOpenPerson={onOpenPerson}
        />
      )}
    </Modal>
  );
}

/** What the body shows besides the tabs: a quick add or a couple's form. */
type View =
  { kind: "tabs" } | { kind: "add"; request: AddRequest } | { kind: "family"; id: number };

/**
 * A form row for an additional name; `key` keeps React rows stable before saving.
 * The period is kept as typed and read when saving.
 */
interface OtherNameRow {
  key: number;
  value: OtherName;
  dateText: string;
  citations: CitationRow[];
}

interface FormState {
  data: PersonData;
  others: OtherNameRow[];
  events: EventRow[];
  /** Sources of the person as a whole. */
  citations: CitationRow[];
  /** Sources of the main name. */
  nameCitations: CitationRow[];
}

function newPerson(): PersonData {
  return {
    sex: "unknown",
    living: "auto",
    name: emptyName(),
    otherNames: [],
    events: [],
    note: "",
    citations: [],
    nameCitations: [],
  };
}

/** Used until the sources have loaded. */
const NO_SOURCES = buildSourceIndex([]);

function EditorBody({
  personId,
  initialTab,
  onClose,
  onOpenPerson,
}: {
  personId: number | null;
  initialTab: EditorTab;
  onClose: () => void;
  onOpenPerson: (personId: number) => void;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const { index: places } = usePlaceIndex();
  const sources = useSourceIndex().index ?? NO_SOURCES;
  const [customKinds, setCustomKinds] = useState<string[]>([]);
  const nextKey = useRef(0);
  const newKey = () => nextKey.current++;
  const toCitationRows = (citations: PersonData["citations"]) =>
    citations.map((citation) => citationToRow(citation, newKey(), formatDate));
  const toRows = (names: OtherName[]) =>
    names.map((value) => ({
      key: newKey(),
      value,
      dateText: dateToText(value.date, formatDate),
      citations: toCitationRows(value.citations),
    }));

  const [form, setForm] = useState<FormState | null>(() =>
    personId === null
      ? { data: newPerson(), others: [], events: [], citations: [], nameCitations: [] }
      : null,
  );
  const [saved, setSaved] = useState<Pick<PersonData, "name" | "sex"> | null>(null);
  const savedName = saved ? formatName(saved.name, nameFormat) : "";
  // The form as loaded, to tell whether anything was changed.
  const loaded = useRef("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tab, setTab] = useState<EditorTab>(initialTab);
  const [view, setView] = useState<View>({ kind: "tabs" });
  // A relative to open once the user agrees to drop the unsaved changes.
  const [leaveFor, setLeaveFor] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    placesApi
      .customEventKinds()
      .then((kinds) => {
        if (!cancelled) setCustomKinds(kinds);
      })
      // Only suggestions; the form works without them.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (personId === null) return;
    let cancelled = false;
    peopleApi
      .get(personId)
      .then((person) => {
        if (cancelled) return;
        const { sex, living, name, otherNames, events, note, citations, nameCitations } = person;
        const loadedForm = {
          data: { sex, living, name, otherNames, events, note, citations, nameCitations },
          others: toRows(otherNames),
          events: events.map((event) => eventToRow(event, newKey, formatDate)),
          citations: toCitationRows(citations),
          nameCitations: toCitationRows(nameCitations),
        };
        setForm(loadedForm);
        loaded.current = JSON.stringify(toData(loadedForm));
        setSaved({ name, sex });
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
    // Load once per opened person; the name and date formats do not matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personId]);

  if (!form) {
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

  const update = (change: Partial<PersonData>) =>
    setForm((current) => current && { ...current, data: { ...current.data, ...change } });
  const updateOther = (key: number, change: Partial<OtherName>) =>
    setForm(
      (current) =>
        current && {
          ...current,
          others: current.others.map((row) =>
            row.key === key ? { ...row, value: { ...row.value, ...change } } : row,
          ),
        },
    );

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    const data = toData(form);
    void run(async () => {
      if (personId === null) changed((await peopleApi.create(data)).history);
      else changed(await peopleApi.update(personId, data));
    });
  };

  const remove = () =>
    void run(async () => {
      if (personId !== null) changed(await peopleApi.delete(personId));
    });

  const openRelative = (id: number) => {
    if (JSON.stringify(toData(form)) === loaded.current) onOpenPerson(id);
    else setLeaveFor(id);
  };

  if (leaveFor !== null) {
    return (
      <Stack>
        <Title order={4}>{t("person.unsavedTitle")}</Title>
        <Text>{t("person.unsavedText")}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setLeaveFor(null)}>
            {t("person.stay")}
          </Button>
          <Button color="red" onClick={() => onOpenPerson(leaveFor)}>
            {t("person.discard")}
          </Button>
        </Group>
      </Stack>
    );
  }

  if (view.kind === "add" && personId !== null) {
    return (
      <AddRelative
        personId={personId}
        personName={savedName || t("people.unnamed")}
        personSex={saved?.sex ?? "unknown"}
        request={view.request}
        onDone={() => setView({ kind: "tabs" })}
        onCancel={() => setView({ kind: "tabs" })}
      />
    );
  }

  if (view.kind === "family") {
    return <FamilyEditor familyId={view.id} onDone={() => setView({ kind: "tabs" })} />;
  }

  if (confirmDelete) {
    return (
      <Stack>
        <Title order={4}>{t("person.deleteTitle")}</Title>
        <Text>{t("person.deleteText", { name: savedName || t("people.unnamed") })}</Text>
        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setConfirmDelete(false)} disabled={busy}>
            {t("person.cancel")}
          </Button>
          <Button color="red" onClick={remove} loading={busy}>
            {t("person.deleteConfirm")}
          </Button>
        </Group>
      </Stack>
    );
  }

  const details = (
    <form onSubmit={save}>
      <Stack gap="lg">
        <Group align="flex-start" gap="xl">
          <Stack gap={6}>
            <Text fw={500} size="sm" id="person-sex">
              {t("person.sex")}
            </Text>
            <SegmentedControl
              aria-labelledby="person-sex"
              value={form.data.sex}
              onChange={(value) => update({ sex: value as PersonData["sex"] })}
              data={SEXES.map((sex) => ({ value: sex, label: t(`sex.${sex}`) }))}
            />
          </Stack>
          <Stack gap={6}>
            <Text fw={500} size="sm" id="person-living">
              {t("person.living")}
            </Text>
            <SegmentedControl
              aria-labelledby="person-living"
              value={form.data.living}
              onChange={(value) => update({ living: value as PersonData["living"] })}
              data={LIVING_STATUSES.map((status) => ({
                value: status,
                label:
                  status === "auto"
                    ? t("status.auto")
                    : t(`status.${status}`, { context: form.data.sex }),
              }))}
            />
            <Text size="xs" c="dimmed">
              {t("person.livingHint")}
            </Text>
          </Stack>
        </Group>

        <Stack gap="xs">
          <Title order={5}>{t("person.mainName")}</Title>
          <NameInputs name={form.data.name} onChange={(name) => update({ name })} autoFocus />
          <CitationsToggle
            label={t("citations.ofName")}
            rows={form.nameCitations}
            onChange={(nameCitations) =>
              setForm((current) => current && { ...current, nameCitations })
            }
            sources={sources}
            newKey={newKey}
          />
        </Stack>

        <Stack gap="xs">
          <Title order={5}>{t("person.otherNames")}</Title>
          {form.others.map((row) => (
            <Paper key={row.key} withBorder p="sm">
              <Stack gap="xs">
                <Group justify="space-between" align="flex-start" wrap="nowrap">
                  <Group align="flex-start" wrap="nowrap" gap="sm" style={{ flex: 1 }}>
                    <Select
                      label={t("person.otherNameKind")}
                      value={row.value.kind}
                      onChange={(value) =>
                        value && updateOther(row.key, { kind: value as OtherNameKind })
                      }
                      data={OTHER_NAME_KINDS.map((kind) => ({
                        value: kind,
                        label: t(`person.kinds.${kind}`),
                      }))}
                      allowDeselect={false}
                      w={220}
                    />
                    <DateInput
                      label={t("person.period")}
                      placeholder={t("person.periodPlaceholder")}
                      value={row.dateText}
                      onChange={(dateText) =>
                        setForm(
                          (current) =>
                            current && {
                              ...current,
                              others: current.others.map((other) =>
                                other.key === row.key ? { ...other, dateText } : other,
                              ),
                            },
                        )
                      }
                      style={{ flex: 1 }}
                    />
                  </Group>
                  <Tooltip label={t("person.removeOtherName")}>
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      mt={26}
                      aria-label={t("person.removeOtherName")}
                      onClick={() =>
                        setForm(
                          (current) =>
                            current && {
                              ...current,
                              others: current.others.filter((other) => other.key !== row.key),
                            },
                        )
                      }
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
                <NameInputs
                  name={row.value.name}
                  onChange={(name) => updateOther(row.key, { name })}
                />
                <CitationsToggle
                  label={t("citations.ofName")}
                  rows={row.citations}
                  onChange={(citations) =>
                    setForm(
                      (current) =>
                        current && {
                          ...current,
                          others: current.others.map((other) =>
                            other.key === row.key ? { ...other, citations } : other,
                          ),
                        },
                    )
                  }
                  sources={sources}
                  newKey={newKey}
                />
              </Stack>
            </Paper>
          ))}
          <Group>
            <Button
              variant="light"
              leftSection={<IconPlus size={16} />}
              onClick={() =>
                setForm(
                  (current) =>
                    current && {
                      ...current,
                      others: [
                        ...current.others,
                        ...toRows([
                          { id: null, kind: "birth", name: emptyName(), date: null, citations: [] },
                        ]),
                      ],
                    },
                )
              }
            >
              {t("person.addOtherName")}
            </Button>
          </Group>
        </Stack>

        <EventsSection
          rows={form.events}
          onChange={(events) => setForm((current) => current && { ...current, events })}
          places={places}
          sources={sources}
          customKinds={customKinds}
          newKey={newKey}
        />

        <NoteEditor
          label={t("notes.title")}
          value={form.data.note}
          onChange={(note) => update({ note })}
        />

        <Stack gap="xs">
          <Title order={5}>{t("citations.ofPerson")}</Title>
          <CitationsEditor
            rows={form.citations}
            onChange={(citations) => setForm((current) => current && { ...current, citations })}
            sources={sources}
            newKey={newKey}
          />
        </Stack>

        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}

        <Group justify="space-between">
          <div>
            {personId !== null && (
              <Button
                variant="subtle"
                color="red"
                leftSection={<IconTrash size={16} />}
                onClick={() => setConfirmDelete(true)}
                disabled={busy}
              >
                {t("person.delete")}
              </Button>
            )}
          </div>
          <Group>
            <Button variant="default" onClick={onClose} disabled={busy}>
              {t("person.cancel")}
            </Button>
            <Button type="submit" loading={busy}>
              {t("person.save")}
            </Button>
          </Group>
        </Group>
      </Stack>
    </form>
  );

  return (
    <Stack gap="md">
      {savedName && (
        <Text fw={600} size="lg" mt={-8}>
          {savedName}
        </Text>
      )}
      <Tabs value={tab} onChange={(value) => setTab(value as EditorTab)} keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="data">{t("person.tabs.data")}</Tabs.Tab>
          <Tabs.Tab value="family">{t("person.tabs.family")}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="data">{details}</Tabs.Panel>
        <Tabs.Panel value="family">
          {personId === null || !saved ? (
            <Text size="sm" c="dimmed">
              {t("person.familyAfterSave")}
            </Text>
          ) : (
            <FamilySection
              personId={personId}
              name={saved.name}
              onOpenPerson={openRelative}
              onAdd={(request) => setView({ kind: "add", request })}
              onEditFamily={(id) => setView({ kind: "family", id })}
            />
          )}
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

/** What "Save" sends: the form with the typed dates read. */
function toData(form: FormState): PersonData {
  return {
    ...form.data,
    otherNames: form.others.map((row) => ({
      ...row.value,
      date: textToDate(row.dateText),
      citations: citationsFromRows(row.citations),
    })),
    events: form.events.map(eventFromRow),
    citations: citationsFromRows(form.citations),
    nameCitations: citationsFromRows(form.nameCitations),
  };
}

/** The seven parts of a name, most used first. */
function NameInputs({
  name,
  onChange,
  autoFocus = false,
}: {
  name: NameFields;
  onChange: (name: NameFields) => void;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const input = (
    part: keyof NameFields,
    extra: { placeholder?: string; autoFocus?: boolean } = {},
  ) => (
    <TextInput
      label={t(`person.fields.${part}`)}
      value={name[part]}
      onChange={(event) => onChange({ ...name, [part]: event.currentTarget.value })}
      maxLength={MAX_NAME_PART_CHARS}
      data-autofocus={extra.autoFocus || undefined}
      placeholder={extra.placeholder}
    />
  );

  return (
    <SimpleGrid cols={3} spacing="sm" verticalSpacing="xs">
      {input("given", { autoFocus })}
      {input("patronymic")}
      {input("surname")}
      {input("birthSurname")}
      {input("nickname")}
      <SimpleGrid cols={2} spacing="sm">
        {input("prefix", { placeholder: t("person.placeholders.prefix") })}
        {input("suffix", { placeholder: t("person.placeholders.suffix") })}
      </SimpleGrid>
    </SimpleGrid>
  );
}

/** The events of the person; waits for the places, which the place fields need. */
function EventsSection({
  rows,
  onChange,
  places,
  sources,
  customKinds,
  newKey,
}: {
  rows: EventRow[];
  onChange: (rows: EventRow[]) => void;
  places: PlaceIndex | null;
  sources: SourceIndex;
  customKinds: string[];
  newKey: () => number;
}) {
  const { t } = useTranslation();
  return (
    <Stack gap="xs">
      <Title order={5}>{t("events.title")}</Title>
      {places ? (
        <EventsEditor
          rows={rows}
          onChange={onChange}
          places={places}
          sources={sources}
          kinds={PERSON_EVENT_KINDS}
          customKinds={customKinds}
          newKey={newKey}
        />
      ) : (
        <Loader size="sm" />
      )}
    </Stack>
  );
}
