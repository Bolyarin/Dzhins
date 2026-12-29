import {
  ActionIcon,
  Alert,
  Button,
  Center,
  Group,
  List,
  Loader,
  Modal,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import { MAX_NAME_PART_CHARS } from "../../api/people";
import {
  MAX_PLACE_NOTE_CHARS,
  PLACE_KINDS,
  placesApi,
  type PlaceData,
  type PlaceKind,
  type PlaceUse,
} from "../../api/places";
import { DateInput } from "../dates/DateInput";
import { MediaStrip } from "../media/MediaStrip";
import { NoteEditor } from "../notes/NoteEditor";
import { dateToText, textToDate, useFormatDate } from "../dates/dateFormat";
import { eventLabel } from "../people/eventText";
import { formatName, useNameFormat } from "../people/names";
import { useOpenTree } from "../trees/treeContext";
import { placeAndDescendants, type PlaceIndex } from "./placeIndex";
import { PlaceInput } from "./PlaceInput";
import { NO_PLACE, type PlaceValue } from "./placeValue";

interface PlaceEditorProps {
  opened: boolean;
  /** The place to edit, or null to add a new one. */
  placeId: number | null;
  index: PlaceIndex;
  onClose: () => void;
}

/** The form for adding and editing a place (spec 5.5). */
export function PlaceEditor({ opened, placeId, index, onClose }: PlaceEditorProps) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      closeOnClickOutside={false}
      title={placeId === null ? t("places.newTitle") : t("places.editTitle")}
    >
      {opened && (
        <EditorBody key={placeId ?? "new"} placeId={placeId} index={index} onClose={onClose} />
      )}
    </Modal>
  );
}

interface OtherNameRow {
  key: number;
  id: number | null;
  name: string;
  dateText: string;
  note: string;
}

interface FormState {
  kind: PlaceKind;
  name: string;
  parent: PlaceValue;
  latitude: number | string;
  longitude: number | string;
  others: OtherNameRow[];
  note: string;
  usage: PlaceUse[];
}

const toNumber = (value: number | string) => (typeof value === "number" ? value : null);

/** "42.6977, 23.3219" (as copied from a map) → both coordinates. */
function coordinatePair(text: string): [number, number] | null {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!match) return null;
  const [latitude, longitude] = [Number(match[1]), Number(match[2])];
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? [latitude, longitude] : null;
}

function EditorBody({
  placeId,
  index,
  onClose,
}: {
  placeId: number | null;
  index: PlaceIndex;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const format = useFormatDate();
  const nameFormat = useNameFormat();
  const nextKey = useRef(0);

  const [form, setForm] = useState<FormState | null>(() =>
    placeId === null
      ? {
          kind: "village",
          name: "",
          parent: NO_PLACE,
          latitude: "",
          longitude: "",
          others: [],
          note: "",
          usage: [],
        }
      : null,
  );
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (placeId === null) return;
    let cancelled = false;
    placesApi
      .get(placeId)
      .then((place) => {
        if (cancelled) return;
        const parent = place.parentId === null ? undefined : index.byId.get(place.parentId);
        setForm({
          kind: place.kind,
          name: place.name,
          parent: parent ? { id: parent.place.id, text: parent.title } : NO_PLACE,
          latitude: place.latitude ?? "",
          longitude: place.longitude ?? "",
          others: place.otherNames.map((other) => ({
            key: nextKey.current++,
            id: other.id,
            name: other.name,
            dateText: dateToText(other.date, format),
            note: other.note,
          })),
          note: place.note,
          usage: place.usage,
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
    // Load once per opened place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeId]);

  const excluded = useMemo(
    () => (placeId === null ? undefined : placeAndDescendants(index, placeId)),
    [index, placeId],
  );
  const childCount = placeId === null ? 0 : (index.children.get(placeId)?.length ?? 0);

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

  const update = (change: Partial<FormState>) =>
    setForm((current) => current && { ...current, ...change });
  const updateOther = (key: number, change: Partial<OtherNameRow>) =>
    setForm(
      (current) =>
        current && {
          ...current,
          others: current.others.map((row) => (row.key === key ? { ...row, ...change } : row)),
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

  const parentMissing = form.parent.id === null && form.parent.text.trim() !== "";
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (form.name.trim() === "" || parentMissing) return;
    const data: PlaceData = {
      kind: form.kind,
      name: form.name,
      parentId: form.parent.id,
      latitude: toNumber(form.latitude),
      longitude: toNumber(form.longitude),
      otherNames: form.others.map((row) => ({
        id: row.id,
        name: row.name,
        date: textToDate(row.dateText),
        note: row.note,
      })),
      note: form.note,
    };
    void run(async () => {
      if (placeId === null) changed((await placesApi.create(data)).history);
      else changed(await placesApi.update(placeId, data));
    });
  };

  const remove = () =>
    void run(async () => {
      if (placeId !== null) changed(await placesApi.delete(placeId));
    });

  const pasteCoordinates = (event: ClipboardEvent<HTMLInputElement>) => {
    const pair = coordinatePair(event.clipboardData.getData("text/plain"));
    if (!pair) return;
    event.preventDefault();
    update({ latitude: pair[0], longitude: pair[1] });
  };

  if (confirmDelete) {
    return (
      <Stack>
        <Title order={4}>{t("places.deleteTitle")}</Title>
        <Text>{t("places.deleteText", { name: form.name })}</Text>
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
            {t("places.deleteConfirm")}
          </Button>
        </Group>
      </Stack>
    );
  }

  const inUse = form.usage.length > 0 || childCount > 0;

  return (
    <form onSubmit={save}>
      <Stack gap="lg">
        <SimpleGrid cols={2} spacing="sm">
          <TextInput
            label={t("places.fields.name")}
            value={form.name}
            onChange={(event) => update({ name: event.currentTarget.value })}
            maxLength={MAX_NAME_PART_CHARS}
            required
            data-autofocus
            // A loaded form comes after the dialog has set the focus.
            autoFocus={placeId !== null}
          />
          <Select
            label={t("places.fields.kind")}
            value={form.kind}
            onChange={(value) => value && update({ kind: value as PlaceKind })}
            data={PLACE_KINDS.map((kind) => ({ value: kind, label: t(`placeKinds.${kind}`) }))}
            allowDeselect={false}
          />
        </SimpleGrid>

        <PlaceInput
          label={t("places.fields.parent")}
          value={form.parent}
          onChange={(parent) => update({ parent })}
          index={index}
          exclude={excluded}
          allowNew={false}
        />

        <Stack gap={4}>
          <SimpleGrid cols={2} spacing="sm">
            <NumberInput
              label={t("places.fields.latitude")}
              value={form.latitude}
              onChange={(latitude) => update({ latitude })}
              onPaste={pasteCoordinates}
              min={-90}
              max={90}
              decimalScale={6}
              hideControls
            />
            <NumberInput
              label={t("places.fields.longitude")}
              value={form.longitude}
              onChange={(longitude) => update({ longitude })}
              onPaste={pasteCoordinates}
              min={-180}
              max={180}
              decimalScale={6}
              hideControls
            />
          </SimpleGrid>
          <Text size="xs" c="dimmed">
            {t("places.coordinatesHint")}
          </Text>
        </Stack>

        <Stack gap="xs">
          <Title order={5}>{t("places.otherNames")}</Title>
          {form.others.map((row) => (
            <Paper key={row.key} withBorder p="sm">
              <Group align="flex-start" wrap="nowrap" gap="sm">
                <SimpleGrid cols={2} spacing="sm" verticalSpacing="xs" style={{ flex: 1 }}>
                  <TextInput
                    label={t("places.fields.otherName")}
                    value={row.name}
                    onChange={(event) => updateOther(row.key, { name: event.currentTarget.value })}
                    maxLength={MAX_NAME_PART_CHARS}
                  />
                  <DateInput
                    label={t("places.fields.period")}
                    placeholder={t("places.periodPlaceholder")}
                    value={row.dateText}
                    onChange={(dateText) => updateOther(row.key, { dateText })}
                  />
                  <TextInput
                    label={t("places.fields.note")}
                    value={row.note}
                    onChange={(event) => updateOther(row.key, { note: event.currentTarget.value })}
                    maxLength={MAX_PLACE_NOTE_CHARS}
                    style={{ gridColumn: "1 / -1" }}
                  />
                </SimpleGrid>
                <Tooltip label={t("places.removeOtherName")}>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    mt={26}
                    aria-label={t("places.removeOtherName")}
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
            </Paper>
          ))}
          <Group>
            <Button
              variant="light"
              leftSection={<IconPlus size={16} />}
              onClick={() =>
                update({
                  others: [
                    ...form.others,
                    { key: nextKey.current++, id: null, name: "", dateText: "", note: "" },
                  ],
                })
              }
            >
              {t("places.addOtherName")}
            </Button>
          </Group>
        </Stack>

        <NoteEditor
          label={t("notes.title")}
          value={form.note}
          onChange={(note) => update({ note })}
        />
        {placeId !== null && (
          <Stack gap="xs">
            <Title order={5}>{t("media.title")}</Title>
            <MediaStrip owner={{ place: placeId }} label={form.name} />
          </Stack>
        )}

        {placeId !== null && (
          <Stack gap="xs">
            <Title order={5}>{t("places.usage")}</Title>
            {form.usage.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("places.unused")}
              </Text>
            ) : (
              <List size="sm" spacing={2}>
                {form.usage.map((use, position) => (
                  <List.Item key={position}>
                    {[
                      use.names
                        .map((name) => formatName(name, nameFormat) || t("people.unnamed"))
                        .join(t("relatives.and")),
                      eventLabel(t, use),
                      format(use.date),
                    ]
                      .filter((part) => part !== "")
                      .join(" · ")}
                  </List.Item>
                ))}
              </List>
            )}
          </Stack>
        )}

        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}

        <Group justify="space-between">
          <Stack gap={2} align="flex-start" maw={260}>
            {placeId !== null && (
              <Button
                variant="subtle"
                color="red"
                leftSection={<IconTrash size={16} />}
                onClick={() => setConfirmDelete(true)}
                disabled={busy || inUse}
              >
                {t("places.delete")}
              </Button>
            )}
            {placeId !== null && inUse && (
              <Text size="xs" c="dimmed">
                {t("places.inUse")}
              </Text>
            )}
          </Stack>
          <Group>
            <Button variant="default" onClick={onClose} disabled={busy}>
              {t("person.cancel")}
            </Button>
            <Button
              type="submit"
              loading={busy}
              disabled={form.name.trim() === "" || parentMissing}
            >
              {t("person.save")}
            </Button>
          </Group>
        </Group>
      </Stack>
    </form>
  );
}
