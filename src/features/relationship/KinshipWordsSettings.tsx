import {
  ActionIcon,
  Button,
  Group,
  Modal,
  Paper,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { IconCopy, IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import { memo, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { currentLanguage } from "../../i18n";
import { useStoredValue } from "../settings/preferences";
import { ENTRY_PATHS, explainPath } from "./kinshipExplanations";
import {
  guessDefinite,
  STANDARD_WORDS,
  withLocalWords,
  WORD_GROUPS,
  type WordId,
} from "./kinshipWords";
import {
  activateSet,
  addSet,
  deleteSet,
  MAX_SET_NAME_CHARS,
  MAX_WORD_CHARS,
  renameSet,
  setDefinite,
  setWord,
  wordSetsSetting,
  type WordSet,
} from "./kinshipWordSets";

/** The value of the standard words in the choice of a set. */
const STANDARD = "standard";

/** The start of a text, at most `max` long, without half a character or a space at the end. */
function shorten(text: string, max: number): string {
  return text
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
}

/** "Local kinship words" in the settings (spec 9): the sets and which one is used. */
export function KinshipWordsSettings() {
  const { t } = useTranslation();
  const { active, sets } = useStoredValue(wordSetsSetting);
  /** The set being named: "new", or the one being renamed. */
  const [naming, setNaming] = useState<WordSet | "new" | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<WordSet | null>(null);
  const editing = sets.find((set) => set.id === editingId);

  const isTaken = (name: string, except?: number) =>
    [{ id: null, name: t("kinshipWords.standard") }, ...sets].some(
      (set) => set.id !== except && set.name.toLowerCase() === name.trim().toLowerCase(),
    );

  const copyName = (name: string, number: number) =>
    number === 1
      ? t("kinshipWords.copyName", { name })
      : t("kinshipWords.copyNameNumbered", { name, number });

  const copy = (set: WordSet) => {
    let name;
    let number = 1;
    do {
      // The old name is shortened to leave room for what marks the copy.
      const room = MAX_SET_NAME_CHARS - copyName("", number).length;
      name = copyName(shorten(set.name, room), number);
      number++;
    } while (isTaken(name));
    addSet(name, set.words);
  };

  return (
    <Paper withBorder p="lg">
      <Stack gap="sm">
        <Text fw={500}>{t("kinshipWords.title")}</Text>
        <Text size="sm" c="dimmed">
          {t("kinshipWords.hint")}
        </Text>
        <Select
          label={t("kinshipWords.active")}
          data={[
            { value: STANDARD, label: t("kinshipWords.standard") },
            ...sets.map((set) => ({ value: String(set.id), label: set.name })),
          ]}
          value={active === null ? STANDARD : String(active)}
          onChange={(value) => value && activateSet(value === STANDARD ? null : Number(value))}
          allowDeselect={false}
        />
        <Text size="sm" fw={500} id="settings-word-sets">
          {t("kinshipWords.sets")}
        </Text>
        <Stack gap="xs" role="list" aria-labelledby="settings-word-sets">
          <Group role="listitem" gap="xs" mih={36}>
            <Text size="sm">{t("kinshipWords.standard")}</Text>
            <Text size="sm" c="dimmed">
              {t("kinshipWords.standardHint")}
            </Text>
          </Group>
          {sets.map((set) => (
            <Group key={set.id} role="listitem" gap="xs" wrap="nowrap">
              <Text size="sm" style={{ flex: 1, overflowWrap: "anywhere" }}>
                {set.name}
              </Text>
              <Button
                variant="default"
                size="xs"
                aria-label={t("kinshipWords.editOf", { name: set.name })}
                onClick={() => setEditingId(set.id)}
              >
                {t("kinshipWords.edit")}
              </Button>
              <SetAction
                label={t("kinshipWords.renameOf", { name: set.name })}
                icon={IconPencil}
                onClick={() => setNaming(set)}
              />
              <SetAction
                label={t("kinshipWords.copyOf", { name: set.name })}
                icon={IconCopy}
                onClick={() => copy(set)}
              />
              <SetAction
                label={t("kinshipWords.deleteOf", { name: set.name })}
                icon={IconTrash}
                color="red"
                onClick={() => setDeleting(set)}
              />
            </Group>
          ))}
        </Stack>
        <Group>
          <Button
            variant="default"
            size="xs"
            leftSection={<IconPlus size={16} />}
            onClick={() => setNaming("new")}
          >
            {t("kinshipWords.new")}
          </Button>
        </Group>
      </Stack>

      <Modal
        opened={naming !== null}
        onClose={() => setNaming(null)}
        title={
          naming === null || naming === "new"
            ? t("kinshipWords.new")
            : t("kinshipWords.renameOf", { name: naming.name })
        }
      >
        {naming !== null && (
          <NameForm
            initial={naming === "new" ? "" : naming.name}
            submitLabel={naming === "new" ? t("kinshipWords.create") : t("kinshipWords.save")}
            isTaken={(name) => isTaken(name, naming === "new" ? undefined : naming.id)}
            onCancel={() => setNaming(null)}
            onSubmit={(name) => {
              // A new set opens at once: it is made to be filled in.
              if (naming === "new") setEditingId(addSet(name));
              else renameSet(naming.id, name);
              setNaming(null);
            }}
          />
        )}
      </Modal>

      <Modal
        opened={editing !== undefined}
        onClose={() => setEditingId(null)}
        title={editing && t("kinshipWords.editOf", { name: editing.name })}
        size="xl"
      >
        {editing && <WordsForm set={editing} onClose={() => setEditingId(null)} />}
      </Modal>

      <Modal
        opened={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t("kinshipWords.deleteTitle")}
      >
        {deleting && (
          <Stack>
            <Text>{t("kinshipWords.deleteText", { name: deleting.name })}</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDeleting(null)}>
                {t("kinshipWords.cancel")}
              </Button>
              <Button
                color="red"
                onClick={() => {
                  deleteSet(deleting.id);
                  setDeleting(null);
                }}
              >
                {t("kinshipWords.deleteButton")}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Paper>
  );
}

function SetAction({
  label,
  icon: Icon,
  color,
  onClick,
}: {
  label: string;
  icon: typeof IconPencil;
  color?: string;
  onClick: () => void;
}) {
  return (
    <Tooltip label={label}>
      <ActionIcon variant="subtle" color={color} aria-label={label} onClick={onClick}>
        <Icon size={16} />
      </ActionIcon>
    </Tooltip>
  );
}

function NameForm({
  initial,
  submitLabel,
  isTaken,
  onCancel,
  onSubmit,
}: {
  initial: string;
  submitLabel: string;
  isTaken: (name: string) => boolean;
  onCancel: () => void;
  onSubmit: (name: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) setError(t("kinshipWords.nameRequired"));
        else if (isTaken(name)) setError(t("kinshipWords.nameTaken"));
        else onSubmit(name);
      }}
    >
      <Stack>
        <TextInput
          label={t("kinshipWords.name")}
          value={name}
          maxLength={MAX_SET_NAME_CHARS}
          error={error}
          data-autofocus
          onChange={(event) => {
            setName(event.currentTarget.value);
            setError(null);
          }}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel}>
            {t("kinshipWords.cancel")}
          </Button>
          <Button type="submit">{submitLabel}</Button>
        </Group>
      </Stack>
    </form>
  );
}

/** All the words of a set. Every change is saved as it is typed. */
function WordsForm({ set, onClose }: { set: WordSet; onClose: () => void }) {
  const { t } = useTranslation();
  const language = currentLanguage();
  const words = useMemo(() => withLocalWords(set.words), [set.words]);
  return (
    <Stack gap="lg">
      <Text size="sm" c="dimmed">
        {t("kinshipWords.editHint")} {t("kinshipWords.derivedHint")}
      </Text>
      {WORD_GROUPS.map((group) => (
        <Stack key={group.id} gap={4}>
          <Text fw={500} id={`kinship-words-${group.id}`}>
            {t(`kinshipWords.groups.${group.id}`)}
          </Text>
          <Table
            aria-labelledby={`kinship-words-${group.id}`}
            layout="fixed"
            verticalSpacing={4}
            withRowBorders={false}
          >
            <Table.Thead>
              <Table.Tr>
                <Table.Th w="26%">{t("kinshipWords.relative")}</Table.Th>
                <Table.Th>{t("kinshipWords.word")}</Table.Th>
                <Table.Th>{t("kinshipWords.definite")}</Table.Th>
                <Table.Th w="32%">{t("glossary.explanation")}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {group.words.map((id) => (
                <WordRow
                  key={id}
                  setId={set.id}
                  id={id}
                  word={set.words[id]?.word ?? ""}
                  definite={set.words[id]?.definite}
                  explanation={explainPath(ENTRY_PATHS[id], language, words)}
                />
              ))}
            </Table.Tbody>
          </Table>
        </Stack>
      ))}
      <Group justify="flex-end">
        <Button onClick={onClose}>{t("kinshipWords.done")}</Button>
      </Group>
    </Stack>
  );
}

const WordRow = memo(function WordRow({
  setId,
  id,
  word,
  definite,
  explanation,
}: {
  setId: number;
  id: WordId;
  word: string;
  definite: string | undefined;
  explanation: string;
}) {
  const { t } = useTranslation();
  const relative = t(`kinshipWords.relatives.${id}`);
  const standard = STANDARD_WORDS[id];
  return (
    <Table.Tr>
      <Table.Td>{relative}</Table.Td>
      <Table.Td>
        <SavedInput
          label={t("kinshipWords.wordOf", { relative })}
          placeholder={standard.word}
          value={word}
          onType={(typed) => setWord(setId, id, typed)}
        />
      </Table.Td>
      <Table.Td>
        <SavedInput
          label={t("kinshipWords.definiteOf", { relative })}
          placeholder={standard.definite}
          value={word && (definite ?? guessDefinite(word))}
          disabled={!word}
          onType={(typed) => setDefinite(setId, id, typed)}
        />
      </Table.Td>
      <Table.Td style={{ overflowWrap: "anywhere" }}>
        <Text size="sm" c="dimmed">
          {explanation}
        </Text>
      </Table.Td>
    </Table.Tr>
  );
});

/** Saves while typing; shows what is typed (spaces, an empty field) until it is left. */
function SavedInput({
  label,
  placeholder,
  value,
  disabled = false,
  onType,
}: {
  label: string;
  placeholder: string;
  value: string;
  disabled?: boolean;
  onType: (typed: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextInput
      size="xs"
      aria-label={label}
      placeholder={placeholder}
      value={draft ?? value}
      maxLength={MAX_WORD_CHARS}
      disabled={disabled}
      onChange={(event) => {
        setDraft(event.currentTarget.value);
        onType(event.currentTarget.value);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
