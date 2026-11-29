import {
  ActionIcon,
  Button,
  CloseButton,
  Combobox,
  Group,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Tooltip,
  useCombobox,
} from "@mantine/core";
import { IconDots, IconPlus, IconTrash } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { MAX_DETAIL_CHARS, RELIABILITIES, type Reliability } from "../../api/sources";
import { DateInput } from "../dates/DateInput";
import { newCitationRow, type CitationRow, type SourceValue } from "./citationRows";
import { findSources, type SourceIndex } from "./useSourceIndex";

/** Most suggestions shown at once. */
const MAX_SUGGESTIONS = 30;

interface CitationsEditorProps {
  rows: CitationRow[];
  onChange: (rows: CitationRow[]) => void;
  sources: SourceIndex;
  newKey: () => number;
}

/** The citations of one record (spec 5.9): source, page, reliability, date, note. */
export function CitationsEditor({ rows, onChange, sources, newKey }: CitationsEditorProps) {
  const { t } = useTranslation();
  const update = (key: number, change: Partial<CitationRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));

  return (
    <Stack gap="xs">
      {rows.map((row) => (
        <CitationCard
          key={row.key}
          row={row}
          sources={sources}
          onChange={(change) => update(row.key, change)}
          onRemove={() => onChange(rows.filter((other) => other.key !== row.key))}
        />
      ))}
      <Group>
        <Button
          variant="subtle"
          size="xs"
          leftSection={<IconPlus size={14} />}
          onClick={() => onChange([...rows, newCitationRow(newKey())])}
        >
          {t("citations.add")}
        </Button>
      </Group>
    </Stack>
  );
}

function CitationCard({
  row,
  sources,
  onChange,
  onRemove,
}: {
  row: CitationRow;
  sources: SourceIndex;
  onChange: (change: Partial<CitationRow>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [more, setMore] = useState(row.dateText !== "" || row.note !== "");
  const source =
    row.source.id !== null && row.source.text === ""
      ? { id: row.source.id, text: sources.byId.get(row.source.id)?.source.title ?? "" }
      : row.source;

  return (
    <Paper withBorder p="xs" role="group" aria-label={t("citations.citation")}>
      <Stack gap="xs">
        <Group align="flex-start" wrap="nowrap" gap="xs">
          <SourceInput
            value={source}
            onChange={(value) => onChange({ source: value })}
            sources={sources}
          />
          <TextInput
            label={t("citations.page")}
            value={row.page}
            onChange={(event) => onChange({ page: event.currentTarget.value })}
            maxLength={MAX_DETAIL_CHARS}
            w={150}
          />
          <Select
            label={t("citations.reliability")}
            placeholder={t("citations.notGiven")}
            value={row.reliability === null ? null : String(row.reliability)}
            onChange={(value) =>
              onChange({ reliability: value === null ? null : (Number(value) as Reliability) })
            }
            data={RELIABILITIES.map((value) => ({
              value: String(value),
              label: t(`citations.reliabilities.${value}`),
            }))}
            clearable
            w={170}
          />
          <Tooltip label={t("citations.more")}>
            <ActionIcon
              variant={more ? "light" : "subtle"}
              mt={26}
              aria-label={t("citations.more")}
              aria-pressed={more}
              onClick={() => setMore((value) => !value)}
            >
              <IconDots size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t("citations.remove")}>
            <ActionIcon
              variant="subtle"
              color="red"
              mt={26}
              aria-label={t("citations.remove")}
              onClick={onRemove}
            >
              <IconTrash size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
        {more && (
          <SimpleGrid cols={2} spacing="xs">
            <DateInput
              label={t("citations.date")}
              value={row.dateText}
              onChange={(dateText) => onChange({ dateText })}
            />
            <TextInput
              label={t("citations.note")}
              value={row.note}
              onChange={(event) => onChange({ note: event.currentTarget.value })}
              maxLength={MAX_DETAIL_CHARS}
            />
          </SimpleGrid>
        )}
      </Stack>
    </Paper>
  );
}

/** Chooses a source of the tree or takes a new title (created on save). */
function SourceInput({
  value,
  onChange,
  sources,
}: {
  value: SourceValue;
  onChange: (value: SourceValue) => void;
  sources: SourceIndex;
}) {
  const { t } = useTranslation();
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  const suggestions = useMemo(
    () => findSources(sources, value.id === null ? value.text : "").slice(0, MAX_SUGGESTIONS),
    [sources, value],
  );
  const typed = value.id === null && value.text.trim() !== "";

  const type = (text: string) => {
    const wanted = text.trim().toLowerCase();
    const exact = sources.items.find((item) => item.source.title.toLowerCase() === wanted);
    onChange({ id: exact ? exact.source.id : null, text });
  };

  return (
    <Combobox
      store={combobox}
      onOptionSubmit={(id) => {
        const item = sources.byId.get(Number(id));
        if (item) onChange({ id: item.source.id, text: item.source.title });
        combobox.closeDropdown();
      }}
    >
      <Combobox.Target>
        <TextInput
          label={t("citations.source")}
          placeholder={t("citations.sourcePlaceholder")}
          value={value.text}
          onChange={(event) => {
            type(event.currentTarget.value);
            combobox.openDropdown();
            combobox.updateSelectedOptionIndex();
          }}
          onClick={() => combobox.openDropdown()}
          onFocus={() => combobox.openDropdown()}
          onBlur={() => combobox.closeDropdown()}
          maxLength={MAX_DETAIL_CHARS}
          description={typed ? t("citations.newSourceHint") : undefined}
          inputWrapperOrder={["label", "input", "description", "error"]}
          style={{ flex: 1 }}
          rightSection={
            value.text !== "" && (
              <CloseButton
                size="sm"
                aria-label={t("citations.clearSource")}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onChange({ id: null, text: "" })}
              />
            )
          }
        />
      </Combobox.Target>
      <Combobox.Dropdown hidden={suggestions.length === 0}>
        <Combobox.Options mah={240} style={{ overflowY: "auto" }}>
          {suggestions.map((item) => (
            <Combobox.Option key={item.source.id} value={String(item.source.id)}>
              <Text size="sm">{item.source.title}</Text>
              {item.source.author && (
                <Text size="xs" c="dimmed">
                  {item.source.author}
                </Text>
              )}
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}

/**
 * A "Sources (n)" button that opens the citations of a record (names and events have
 * them, but most often none).
 */
export function CitationsToggle({
  label,
  rows,
  ...props
}: CitationsEditorProps & { label: string }) {
  const [open, setOpen] = useState(rows.length > 0);
  return (
    <Stack gap="xs">
      <Group>
        <Button
          variant="subtle"
          size="xs"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
        >
          {rows.length ? `${label} (${rows.length})` : label}
        </Button>
      </Group>
      {open && <CitationsEditor rows={rows} {...props} />}
    </Stack>
  );
}
