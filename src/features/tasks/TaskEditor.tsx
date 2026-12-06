import {
  Alert,
  Anchor,
  Button,
  CloseButton,
  Group,
  Loader,
  Modal,
  MultiSelect,
  Stack,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage } from "../../api/errors";
import {
  MAX_TASK_DESCRIPTION_CHARS,
  MAX_TASK_TITLE_CHARS,
  tasksApi,
  type Task,
  type TaskData,
} from "../../api/tasks";
import { PersonPicker } from "../people/PersonPicker";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { useSourceIndex } from "../sources/useSourceIndex";
import { useOpenTree } from "../trees/treeContext";

/** What the form is open for: a new task (maybe about someone already) or a task. */
export type TaskEditing =
  { kind: "new"; people: number[]; sources: number[] } | { kind: "edit"; task: Task };

interface TaskEditorProps {
  editing: TaskEditing | null;
  onClose: () => void;
}

/** The form of a research task (spec 7.6). */
export function TaskEditor({ editing, onClose }: TaskEditorProps) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={editing !== null}
      onClose={onClose}
      size="lg"
      closeOnClickOutside={false}
      title={editing?.kind === "edit" ? t("tasks.editTitle") : t("tasks.newTitle")}
    >
      {editing && (
        <EditorBody
          key={editing.kind === "edit" ? editing.task.id : "new"}
          editing={editing}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

function EditorBody({ editing, onClose }: { editing: TaskEditing; onClose: () => void }) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const people = usePeopleIndex();
  const { index: sources } = useSourceIndex();
  const task = editing.kind === "edit" ? editing.task : null;
  const [form, setForm] = useState<TaskData>(() =>
    editing.kind === "edit"
      ? {
          title: editing.task.title,
          description: editing.task.description,
          people: [...editing.task.people],
          sources: [...editing.task.sources],
        }
      : { title: "", description: "", people: editing.people, sources: editing.sources },
  );
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const update = (change: Partial<TaskData>) => setForm((old) => ({ ...old, ...change }));
  const missingTitle = !form.title.trim();

  const chosen = useMemo(() => new Set(form.people), [form.people]);
  const sourceOptions = useMemo(
    () =>
      (sources?.items ?? []).map((item) => ({
        value: String(item.source.id),
        label: item.source.title,
      })),
    [sources],
  );

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (missingTitle) return;
    void run(async () => {
      if (task) changed(await tasksApi.update(task.id, form));
      else changed((await tasksApi.create(form)).history);
    });
  };

  return (
    <form onSubmit={save} noValidate>
      <Stack>
        <TextInput
          label={t("tasks.fields.title")}
          placeholder={t("tasks.fields.titlePlaceholder")}
          value={form.title}
          onChange={(event) => update({ title: event.currentTarget.value })}
          error={tried && missingTitle ? t("tasks.titleRequired") : undefined}
          maxLength={MAX_TASK_TITLE_CHARS}
          required
          data-autofocus
        />
        <Textarea
          label={t("tasks.fields.description")}
          value={form.description}
          onChange={(event) => update({ description: event.currentTarget.value })}
          maxLength={MAX_TASK_DESCRIPTION_CHARS}
          autosize
          minRows={3}
          maxRows={10}
        />

        <Stack gap={6}>
          <Text size="sm" fw={500}>
            {t("tasks.fields.people")}
          </Text>
          {form.people.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("tasks.noPeople")}
            </Text>
          ) : (
            <Stack gap={2} role="list" aria-label={t("tasks.fields.people")}>
              {form.people.map((id) => {
                const option = people?.byId.get(id);
                const name = option?.name ?? t("people.unnamed");
                return (
                  <Group key={id} gap={6} wrap="nowrap" role="listitem">
                    <Anchor component={Link} to={`/people/${id}`} size="sm">
                      {name}
                    </Anchor>
                    {option?.years && (
                      <Text size="xs" c="dimmed">
                        {option.years}
                      </Text>
                    )}
                    <CloseButton
                      size="sm"
                      aria-label={t("tasks.removePerson", { name })}
                      onClick={() => update({ people: form.people.filter((p) => p !== id) })}
                    />
                  </Group>
                );
              })}
            </Stack>
          )}
          {people ? (
            <PersonPicker
              label={t("tasks.fields.addPerson")}
              value={null}
              onChange={(id) => {
                if (id !== null && !chosen.has(id)) update({ people: [...form.people, id] });
              }}
              people={people}
              exclude={chosen}
            />
          ) : (
            <Loader size="sm" />
          )}
        </Stack>

        <MultiSelect
          label={t("tasks.fields.sources")}
          placeholder={form.sources.length === 0 ? t("tasks.fields.sourcesPlaceholder") : undefined}
          data={sourceOptions}
          value={form.sources.map(String)}
          onChange={(values) => update({ sources: values.map(Number) })}
          nothingFoundMessage={t("tasks.fields.noSources")}
          searchable
          hidePickedOptions
          clearable
        />

        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}

        <Group justify="space-between">
          <div>
            {task && (
              <Button
                variant="subtle"
                color="red"
                leftSection={<IconTrash size={16} />}
                onClick={() => void run(async () => changed(await tasksApi.delete(task.id)))}
                disabled={busy}
              >
                {t("tasks.delete")}
              </Button>
            )}
          </div>
          <Group>
            <Button variant="default" onClick={onClose} disabled={busy}>
              {t("tasks.cancel")}
            </Button>
            <Button type="submit" loading={busy}>
              {t("tasks.save")}
            </Button>
          </Group>
        </Group>
      </Stack>
    </form>
  );
}
