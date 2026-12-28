import {
  Alert,
  Anchor,
  Button,
  Center,
  Group,
  List,
  Loader,
  Modal,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage } from "../../api/errors";
import {
  MAX_DETAIL_CHARS,
  sourcesApi,
  type CitationUse,
  type RepositorySummary,
  type SourceData,
} from "../../api/sources";
import { searchKey } from "../../lib/search";
import { useFormatDate } from "../dates/dateFormat";
import { MediaStrip } from "../media/MediaStrip";
import { NoteEditor } from "../notes/NoteEditor";
import { eventLabel } from "../people/eventText";
import { formatName, useNameFormat } from "../people/names";
import { useTasks } from "../tasks/useTasks";
import { useOpenTree } from "../trees/treeContext";
import type { SourceValue } from "./citationRows";
import { NamedRefInput, type NamedOption } from "./NamedRefInput";

interface SourceEditorProps {
  opened: boolean;
  /** The source to edit, or null to add a new one. */
  sourceId: number | null;
  repositories: RepositorySummary[];
  onClose: () => void;
}

/** The form of a source (spec 5.9, 6.7), with the citations that use it. */
export function SourceEditor({ opened, sourceId, repositories, onClose }: SourceEditorProps) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      closeOnClickOutside={false}
      title={sourceId === null ? t("sources.newTitle") : t("sources.editTitle")}
    >
      {opened && (
        <EditorBody
          key={sourceId ?? "new"}
          sourceId={sourceId}
          repositories={repositories}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

interface FormState {
  title: string;
  author: string;
  publication: string;
  repository: SourceValue;
  note: string;
  usage: CitationUse[];
}

function EditorBody({
  sourceId,
  repositories,
  onClose,
}: {
  sourceId: number | null;
  repositories: RepositorySummary[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const { tasks } = useTasks();
  const taskCount =
    sourceId === null ? 0 : (tasks ?? []).filter((task) => task.sources.includes(sourceId)).length;
  const [form, setForm] = useState<FormState | null>(() =>
    sourceId === null
      ? {
          title: "",
          author: "",
          publication: "",
          repository: { id: null, text: "" },
          note: "",
          usage: [],
        }
      : null,
  );
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (sourceId === null) return;
    let cancelled = false;
    sourcesApi
      .get(sourceId)
      .then((source) => {
        if (cancelled) return;
        const repositoryId =
          source.repository && "id" in source.repository ? source.repository.id : null;
        const repository = repositories.find((r) => r.id === repositoryId);
        setForm({
          title: source.title,
          author: source.author,
          publication: source.publication,
          repository: repository
            ? { id: repository.id, text: repository.name }
            : { id: null, text: "" },
          note: source.note,
          usage: source.usage,
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
    // Load once per opened source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);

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
  const options: NamedOption[] = repositories
    .map((repository) => ({
      id: repository.id,
      label: repository.name,
      description: repository.address || undefined,
      searchKey: searchKey(`${repository.name} ${repository.address}`),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "bg"));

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
    if (form.title.trim() === "") return;
    const typed = form.repository.text.trim();
    const data: SourceData = {
      title: form.title,
      author: form.author,
      publication: form.publication,
      repository:
        form.repository.id !== null ? { id: form.repository.id } : typed ? { new: typed } : null,
      note: form.note,
    };
    void run(async () => {
      if (sourceId === null) changed((await sourcesApi.create(data)).history);
      else changed(await sourcesApi.update(sourceId, data));
    });
  };

  if (confirmDelete) {
    return (
      <Stack>
        <Title order={4}>{t("sources.deleteTitle")}</Title>
        <Text>{t("sources.deleteText", { name: form.title })}</Text>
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
            onClick={() =>
              void run(async () => {
                if (sourceId !== null) changed(await sourcesApi.delete(sourceId));
              })
            }
          >
            {t("sources.deleteConfirm")}
          </Button>
        </Group>
      </Stack>
    );
  }

  const usedFor = (use: CitationUse) => {
    switch (use.record) {
      case "person":
        return t("sources.forPerson");
      case "name":
        return t("sources.forName", {
          name: use.name ? formatName(use.name, nameFormat) : "",
        });
      case "event":
        return [
          use.eventKind
            ? eventLabel(t, {
                kind: use.eventKind,
                customKind: use.eventCustomKind,
                bothRites: use.eventBothRites,
              })
            : "",
          formatDate(use.eventDate),
        ]
          .filter(Boolean)
          .join(", ");
      case "family":
        return t("sources.forFamily");
    }
  };
  const inUse = form.usage.length > 0;

  return (
    <form onSubmit={save}>
      <Stack gap="md">
        <TextInput
          label={t("sources.fields.title")}
          value={form.title}
          onChange={(event) => update({ title: event.currentTarget.value })}
          maxLength={MAX_DETAIL_CHARS}
          required
          data-autofocus
        />
        <TextInput
          label={t("sources.fields.author")}
          value={form.author}
          onChange={(event) => update({ author: event.currentTarget.value })}
          maxLength={MAX_DETAIL_CHARS}
        />
        <Textarea
          label={t("sources.fields.publication")}
          value={form.publication}
          onChange={(event) => update({ publication: event.currentTarget.value })}
          maxLength={MAX_DETAIL_CHARS}
          autosize
          minRows={1}
          maxRows={4}
        />
        <NamedRefInput
          label={t("sources.fields.repository")}
          value={form.repository}
          onChange={(repository) => update({ repository })}
          options={options}
          newHint={t("sources.newRepositoryHint")}
        />
        <NoteEditor
          label={t("notes.title")}
          value={form.note}
          onChange={(note) => update({ note })}
        />
        {sourceId !== null && (
          <Stack gap="xs">
            <Title order={5}>{t("media.title")}</Title>
            <MediaStrip owner={{ source: sourceId }} label={form.title} />
          </Stack>
        )}

        {sourceId !== null && (
          <Stack gap="xs">
            <Title order={5}>{t("sources.usage")}</Title>
            {form.usage.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("sources.unused")}
              </Text>
            ) : (
              <List size="sm" spacing={4}>
                {form.usage.map((use) => {
                  const names =
                    use.names
                      .map((name) => formatName(name, nameFormat) || t("people.unnamed"))
                      .join(t("relatives.and")) || t("people.unnamed");
                  return (
                    <List.Item key={use.citationId}>
                      {use.personId !== null ? (
                        <Anchor component={Link} to={`/people/${use.personId}`} size="sm">
                          {names}
                        </Anchor>
                      ) : (
                        names
                      )}
                      {" · "}
                      {[usedFor(use), use.page].filter(Boolean).join(" · ")}
                    </List.Item>
                  );
                })}
              </List>
            )}
          </Stack>
        )}

        {sourceId !== null && tasks !== null && (
          <Stack gap="xs">
            <Title order={5}>{t("tasks.title")}</Title>
            <Group gap="sm">
              <Text size="sm" c={taskCount === 0 ? "dimmed" : undefined}>
                {taskCount === 0
                  ? t("tasks.ofSourceNone")
                  : t("tasks.ofSource", { count: taskCount })}
              </Text>
              <Anchor component={Link} to={`/tasks?source=${sourceId}`} size="sm">
                {t("tasks.openList")}
              </Anchor>
            </Group>
          </Stack>
        )}

        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}

        <Group justify="space-between" align="flex-start">
          <Stack gap={2} align="flex-start" maw={260}>
            {sourceId !== null && (
              <Button
                variant="subtle"
                color="red"
                leftSection={<IconTrash size={16} />}
                onClick={() => setConfirmDelete(true)}
                disabled={busy || inUse}
              >
                {t("sources.delete")}
              </Button>
            )}
            {sourceId !== null && inUse && (
              <Text size="xs" c="dimmed">
                {t("sources.inUse")}
              </Text>
            )}
          </Stack>
          <Group>
            <Button variant="default" onClick={onClose} disabled={busy}>
              {t("person.cancel")}
            </Button>
            <Button type="submit" loading={busy} disabled={form.title.trim() === ""}>
              {t("person.save")}
            </Button>
          </Group>
        </Group>
      </Stack>
    </form>
  );
}
