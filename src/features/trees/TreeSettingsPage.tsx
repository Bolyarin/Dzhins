import { Alert, Button, Group, Loader, Paper, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAlertCircle, IconFolderOpen } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate } from "react-router";
import { errorMessage } from "../../api/errors";
import { peopleApi } from "../../api/people";
import { treesApi } from "../../api/trees";
import { NoteEditor } from "../notes/NoteEditor";
import { formatName, useNameFormat } from "../people/names";
import { ClansSettings } from "../clans/ClansSettings";
import { LabelsSettings } from "../relations/LabelsSettings";
import { useOpenTree } from "./treeContext";

interface Loaded {
  note: string;
  mainPerson: { id: number; name: string } | null;
}

/** Name and file, main person and the note for the whole tree (spec 5.11). */
export function TreeSettingsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { tree, ready, revision, changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // Grows with every load, so the note editor starts again from what is saved.
  const [loadCount, setLoadCount] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const path = tree?.path;
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    (async () => {
      const [savedNote, mainId] = await Promise.all([treesApi.note(), peopleApi.mainPerson()]);
      const person = mainId === null ? null : await peopleApi.get(mainId);
      if (cancelled) return;
      const name = person ? formatName(person.name, nameFormat) || t("people.unnamed") : "";
      setLoaded({ note: savedNote, mainPerson: person ? { id: person.id, name } : null });
      setNote(savedNote);
      setLoadCount((count) => count + 1);
    })().catch((failure: unknown) => {
      if (!cancelled) setError(errorMessage(t, failure));
    });
    return () => {
      cancelled = true;
    };
  }, [path, revision, nameFormat, t]);

  if (ready && !tree) return <Navigate to="/" replace />;
  if (!tree) return null;

  const run = async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      setError(errorMessage(t, failure));
    } finally {
      setBusy(false);
    }
  };

  const saveNote = () =>
    run(async () => {
      changed(await treesApi.setNote(note));
      notifications.show({ message: t("treeSettings.saved"), autoClose: 3000 });
    });

  const clearMainPerson = () =>
    run(async () => {
      changed(await peopleApi.setMainPerson(null));
    });

  return (
    <Stack gap="lg" maw={760}>
      <Title order={2}>{t("treeSettings.title")}</Title>
      {error && (
        <Alert color="red" icon={<IconAlertCircle size={18} />} role="alert">
          {error}
        </Alert>
      )}

      <Paper withBorder p="lg">
        <Stack gap="xs">
          <Text fw={600} size="lg">
            {tree.name}
          </Text>
          <Group gap="xs" wrap="nowrap" align="center">
            <Text size="sm" c="dimmed" style={{ wordBreak: "break-all" }}>
              {t("treeSettings.file")}: {tree.path}
            </Text>
          </Group>
          <Text size="sm" c="dimmed">
            {t("treeSettings.fileHint")}
          </Text>
          <Group>
            <Button
              variant="default"
              size="xs"
              leftSection={<IconFolderOpen size={16} />}
              onClick={() => void run(() => treesApi.reveal(tree.path))}
            >
              {t("treeSettings.reveal")}
            </Button>
          </Group>
        </Stack>
      </Paper>

      <Paper withBorder p="lg">
        <Stack gap="xs">
          <Text fw={500} id="tree-main-person">
            {t("treeSettings.mainPerson")}
          </Text>
          {!loaded ? (
            <Loader size="sm" />
          ) : loaded.mainPerson ? (
            <Group justify="space-between" aria-labelledby="tree-main-person" role="group">
              <Stack gap={0}>
                <Text>{loaded.mainPerson.name}</Text>
                <Text size="sm" c="dimmed">
                  {t("treeSettings.mainPersonHint")}
                </Text>
              </Stack>
              <Group gap="xs">
                <Button
                  variant="default"
                  size="xs"
                  onClick={() => void navigate(`/people/${loaded.mainPerson?.id}`)}
                >
                  {t("treeSettings.openMainPerson")}
                </Button>
                <Button
                  variant="default"
                  size="xs"
                  disabled={busy}
                  onClick={() => void clearMainPerson()}
                >
                  {t("treeSettings.clearMainPerson")}
                </Button>
              </Group>
            </Group>
          ) : (
            <Text size="sm" c="dimmed">
              {t("treeSettings.noMainPerson")}
            </Text>
          )}
        </Stack>
      </Paper>

      <Paper withBorder p="lg">
        <Stack gap="xs">
          {loaded ? (
            <NoteEditor
              key={loadCount}
              label={t("treeSettings.note")}
              value={loaded.note}
              onChange={setNote}
            />
          ) : (
            <Loader size="sm" />
          )}
          <Text size="sm" c="dimmed">
            {t("treeSettings.noteHint")}
          </Text>
          <Group justify="flex-end">
            <Button
              onClick={() => void saveNote()}
              loading={busy}
              disabled={!loaded || note.trim() === loaded.note.trim()}
            >
              {t("treeSettings.save")}
            </Button>
          </Group>
        </Stack>
      </Paper>

      <LabelsSettings />
      <ClansSettings />
    </Stack>
  );
}
