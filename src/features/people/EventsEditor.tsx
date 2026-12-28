import {
  ActionIcon,
  Autocomplete,
  Button,
  Checkbox,
  Group,
  Menu,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MAX_DESCRIPTION_CHARS, MAX_NAME_PART_CHARS, type EventKind } from "../../api/people";
import { textToDate } from "../dates/dateFormat";
import { DateInput } from "../dates/DateInput";
import type { PlaceIndex } from "../places/placeIndex";
import { NoteEditor } from "../notes/NoteEditor";
import { PlaceInput } from "../places/PlaceInput";
import { CitationsToggle } from "../sources/CitationsEditor";
import type { SourceIndex } from "../sources/useSourceIndex";
import { isExactDate, isMarriage, newEventRow, type EventRow } from "./eventRows";

interface EventsEditorProps {
  rows: EventRow[];
  onChange: (rows: EventRow[]) => void;
  places: PlaceIndex;
  sources: SourceIndex;
  /** The event types to offer: a person's or a couple's. */
  kinds: readonly EventKind[];
  /** The user's own event types used so far, suggested for "other". */
  customKinds: string[];
  newKey: () => number;
}

/** The events of a person in the edit form (spec 5.3). */
export function EventsEditor({
  rows,
  onChange,
  places,
  sources,
  kinds,
  customKinds,
  newKey,
}: EventsEditorProps) {
  const { t } = useTranslation();
  const update = (key: number, change: Partial<EventRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const add = (kind: EventKind) => onChange([...rows, newEventRow(kind, newKey())]);

  return (
    <Stack gap="xs">
      {rows.length === 0 && (
        <Text size="sm" c="dimmed">
          {t("events.none")}
        </Text>
      )}
      {rows.map((row) => {
        const place =
          row.place.id !== null && row.place.text === ""
            ? { id: row.place.id, text: places.byId.get(row.place.id)?.title ?? "" }
            : row.place;
        const exact = isExactDate(textToDate(row.dateText));
        return (
          <Paper
            key={row.key}
            withBorder
            p="sm"
            role="group"
            aria-label={t(`eventKinds.${row.kind}`)}
          >
            <Stack gap="xs">
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Group align="flex-start" wrap="nowrap" gap="sm" style={{ flex: 1 }}>
                  <Select
                    label={t("events.kind")}
                    value={row.kind}
                    onChange={(value) => value && update(row.key, { kind: value as EventKind })}
                    data={kinds.map((kind) => ({
                      value: kind,
                      label: t(`eventKinds.${kind}`),
                    }))}
                    allowDeselect={false}
                    w={200}
                  />
                  {row.kind === "other" && (
                    <Autocomplete
                      label={t("events.customKind")}
                      placeholder={t("events.customKindPlaceholder")}
                      value={row.customKind}
                      onChange={(customKind) => update(row.key, { customKind })}
                      data={customKinds}
                      maxLength={MAX_NAME_PART_CHARS}
                      style={{ flex: 1 }}
                    />
                  )}
                </Group>
                <Tooltip label={t("events.remove")}>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    mt={26}
                    aria-label={t("events.remove")}
                    onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Tooltip>
              </Group>
              <SimpleGrid cols={2} spacing="sm">
                <DateInput
                  label={t("events.date")}
                  value={row.dateText}
                  onChange={(dateText) => update(row.key, { dateText })}
                />
                <PlaceInput
                  label={t("events.place")}
                  value={place}
                  onChange={(value) => update(row.key, { place: value })}
                  index={places}
                />
              </SimpleGrid>
              {!exact && row.time && (
                <Text size="xs" c="orange" role="status">
                  {t("events.timeCleared")}
                </Text>
              )}
              {(exact || row.kind === "birth") && (
                <SimpleGrid cols={2} spacing="sm">
                  {exact && (
                    <TextInput
                      type="time"
                      label={t("events.time")}
                      value={row.time}
                      onChange={(event) => update(row.key, { time: event.currentTarget.value })}
                    />
                  )}
                  {row.kind === "birth" && (
                    <DateInput
                      label={t("events.registered")}
                      value={row.registeredText}
                      onChange={(registeredText) => update(row.key, { registeredText })}
                    />
                  )}
                </SimpleGrid>
              )}
              {isMarriage(row.kind) && (
                <Checkbox
                  label={t("events.bothRites")}
                  checked={row.bothRites}
                  onChange={(event) => update(row.key, { bothRites: event.currentTarget.checked })}
                />
              )}
              <Textarea
                label={t("events.description")}
                value={row.description}
                onChange={(event) => update(row.key, { description: event.currentTarget.value })}
                maxLength={MAX_DESCRIPTION_CHARS}
                autosize
                minRows={1}
                maxRows={4}
              />
              <EventNote note={row.note} onChange={(note) => update(row.key, { note })} />
              <CitationsToggle
                label={t("citations.title")}
                rows={row.citations}
                onChange={(citations) => update(row.key, { citations })}
                sources={sources}
                newKey={newKey}
              />
            </Stack>
          </Paper>
        );
      })}
      <Group>
        <Menu position="bottom-start" withinPortal>
          <Menu.Target>
            <Button variant="light" leftSection={<IconPlus size={16} />}>
              {t("events.add")}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            {kinds.map((kind) => (
              <Menu.Item key={kind} onClick={() => add(kind)}>
                {t(`eventKinds.${kind}`)}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </Group>
    </Stack>
  );
}

/** The note of an event, behind a button while it is empty. */
function EventNote({ note, onChange }: { note: string; onChange: (note: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(note !== "");
  if (open) return <NoteEditor label={t("notes.title")} value={note} onChange={onChange} />;
  return (
    <Group>
      <Button variant="subtle" size="xs" onClick={() => setOpen(true)}>
        {t("notes.add")}
      </Button>
    </Group>
  );
}
