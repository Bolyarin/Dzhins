import {
  Alert,
  Button,
  Center,
  Group,
  List,
  Loader,
  Modal,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import { MAX_DETAIL_CHARS, sourcesApi, type RepositoryData } from "../../api/sources";
import { NoteEditor } from "../notes/NoteEditor";
import { useOpenTree } from "../trees/treeContext";
import type { SourceIndex } from "./useSourceIndex";

interface RepositoryEditorProps {
  opened: boolean;
  /** The repository to edit, or null to add a new one. */
  repositoryId: number | null;
  sources: SourceIndex;
  onClose: () => void;
}

/** The form of an archive or library (spec 5.9, 6.7). */
export function RepositoryEditor({
  opened,
  repositoryId,
  sources,
  onClose,
}: RepositoryEditorProps) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      closeOnClickOutside={false}
      title={repositoryId === null ? t("repositories.newTitle") : t("repositories.editTitle")}
    >
      {opened && (
        <EditorBody
          key={repositoryId ?? "new"}
          repositoryId={repositoryId}
          sources={sources}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

function EditorBody({
  repositoryId,
  sources,
  onClose,
}: {
  repositoryId: number | null;
  sources: SourceIndex;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const [form, setForm] = useState<(RepositoryData & { sources: number[] }) | null>(() =>
    repositoryId === null ? { name: "", address: "", note: "", sources: [] } : null,
  );
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (repositoryId === null) return;
    let cancelled = false;
    sourcesApi
      .getRepository(repositoryId)
      .then((repository) => {
        if (!cancelled) setForm(repository);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [repositoryId]);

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

  const update = (change: Partial<RepositoryData>) =>
    setForm((current) => current && { ...current, ...change });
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
    if (form.name.trim() === "") return;
    const data = { name: form.name, address: form.address, note: form.note };
    void run(async () => {
      if (repositoryId === null) changed((await sourcesApi.createRepository(data)).history);
      else changed(await sourcesApi.updateRepository(repositoryId, data));
    });
  };

  if (confirmDelete) {
    return (
      <Stack>
        <Title order={4}>{t("repositories.deleteTitle")}</Title>
        <Text>{t("repositories.deleteText", { name: form.name })}</Text>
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
                if (repositoryId !== null) changed(await sourcesApi.deleteRepository(repositoryId));
              })
            }
          >
            {t("sources.deleteConfirm")}
          </Button>
        </Group>
      </Stack>
    );
  }

  const inUse = form.sources.length > 0;
  return (
    <form onSubmit={save}>
      <Stack gap="md">
        <TextInput
          label={t("repositories.fields.name")}
          value={form.name}
          onChange={(event) => update({ name: event.currentTarget.value })}
          maxLength={MAX_DETAIL_CHARS}
          required
          data-autofocus
        />
        <TextInput
          label={t("repositories.fields.address")}
          value={form.address}
          onChange={(event) => update({ address: event.currentTarget.value })}
          maxLength={MAX_DETAIL_CHARS}
        />
        <NoteEditor
          label={t("notes.title")}
          value={form.note}
          onChange={(note) => update({ note })}
        />
        {repositoryId !== null && (
          <Stack gap="xs">
            <Title order={5}>{t("repositories.sources")}</Title>
            {form.sources.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("repositories.noSources")}
              </Text>
            ) : (
              <List size="sm">
                {form.sources.map((id) => (
                  <List.Item key={id}>{sources.byId.get(id)?.source.title ?? ""}</List.Item>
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
        <Group justify="space-between" align="flex-start">
          <Stack gap={2} align="flex-start" maw={260}>
            {repositoryId !== null && (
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
            {repositoryId !== null && inUse && (
              <Text size="xs" c="dimmed">
                {t("repositories.inUse")}
              </Text>
            )}
          </Stack>
          <Group>
            <Button variant="default" onClick={onClose} disabled={busy}>
              {t("person.cancel")}
            </Button>
            <Button type="submit" loading={busy} disabled={form.name.trim() === ""}>
              {t("person.save")}
            </Button>
          </Group>
        </Group>
      </Stack>
    </form>
  );
}
