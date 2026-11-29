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
import { dateToText, textToDate, useFormatDate } from "../dates/dateFormat";
import type { PlaceIndex } from "../places/placeIndex";
import { usePlaceIndex } from "../places/usePlaceIndex";
import { useOpenTree } from "../trees/treeContext";
import { eventFromRow, eventToRow, type EventRow } from "./eventRows";
import { EventsEditor } from "./EventsEditor";
import { formatName, useNameFormat } from "./names";

interface PersonEditorProps {
  opened: boolean;
  /** The person to edit, or null to add a new one. */
  personId: number | null;
  onClose: () => void;
}

/** The form for adding and editing a person: sex, living or deceased, names and events. */
export function PersonEditor({ opened, personId, onClose }: PersonEditorProps) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="xl"
      closeOnClickOutside={false}
      title={personId === null ? t("person.newTitle") : t("person.editTitle")}
    >
      {opened && <EditorBody key={personId ?? "new"} personId={personId} onClose={onClose} />}
    </Modal>
  );
}

/**
 * A form row for an additional name; `key` keeps React rows stable before saving.
 * The period is kept as typed and read when saving.
 */
interface OtherNameRow {
  key: number;
  value: OtherName;
  dateText: string;
}

interface FormState {
  data: PersonData;
  others: OtherNameRow[];
  events: EventRow[];
}

function newPerson(): PersonData {
  return { sex: "unknown", living: "auto", name: emptyName(), otherNames: [], events: [] };
}

function EditorBody({ personId, onClose }: { personId: number | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const { index: places } = usePlaceIndex();
  const [customKinds, setCustomKinds] = useState<string[]>([]);
  const nextKey = useRef(0);
  const newKey = () => nextKey.current++;
  const toRows = (names: OtherName[]) =>
    names.map((value) => ({
      key: newKey(),
      value,
      dateText: dateToText(value.date, formatDate),
    }));

  const [form, setForm] = useState<FormState | null>(() =>
    personId === null ? { data: newPerson(), others: [], events: [] } : null,
  );
  const [savedName, setSavedName] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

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
        const { sex, living, name, otherNames, events } = person;
        setForm({
          data: { sex, living, name, otherNames, events },
          others: toRows(otherNames),
          events: events.map((event) => eventToRow(event, newKey(), formatDate)),
        });
        setSavedName(formatName(name, nameFormat));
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
    const data: PersonData = {
      ...form.data,
      otherNames: form.others.map((row) => ({ ...row.value, date: textToDate(row.dateText) })),
      events: form.events.map(eventFromRow),
    };
    void run(async () => {
      if (personId === null) changed((await peopleApi.create(data)).history);
      else changed(await peopleApi.update(personId, data));
    });
  };

  const remove = () =>
    void run(async () => {
      if (personId !== null) changed(await peopleApi.delete(personId));
    });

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

  return (
    <form onSubmit={save}>
      <Stack gap="lg">
        {savedName && (
          <Text fw={600} size="lg" mt={-8}>
            {savedName}
          </Text>
        )}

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
                        ...toRows([{ id: null, kind: "birth", name: emptyName(), date: null }]),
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
          customKinds={customKinds}
          newKey={newKey}
        />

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
  customKinds,
  newKey,
}: {
  rows: EventRow[];
  onChange: (rows: EventRow[]) => void;
  places: PlaceIndex | null;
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
          customKinds={customKinds}
          newKey={newKey}
        />
      ) : (
        <Loader size="sm" />
      )}
    </Stack>
  );
}
