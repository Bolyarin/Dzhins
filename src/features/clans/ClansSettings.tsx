import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  clansApi,
  MAX_CLAN_CHARS,
  MAX_CLAN_NOTE_CHARS,
  type Clan,
  type ClanData,
} from "../../api/clans";
import { LabelColorButton } from "../relations/Labels";
import { useOpenTree } from "../trees/treeContext";
import classes from "./Clans.module.css";
import { clanError } from "./clanTexts";
import { useClans } from "./useClans";

/** The clans of the tree: names, colours, descriptions and deleting (spec 5.13). */
export function ClansSettings() {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const { index, error: loadError } = useClans();
  const [deleting, setDeleting] = useState<Clan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async (clan: Clan) => {
    setBusy(true);
    try {
      changed(await clansApi.delete(clan.id));
      setDeleting(null);
    } catch (err) {
      setError(clanError(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Paper withBorder p="lg">
      <Stack gap="sm">
        <Text fw={500} id="tree-clans">
          {t("clans.title")}
        </Text>
        {loadError !== null ? (
          <Alert color="red" role="alert">
            {t("clans.loadError")}
          </Alert>
        ) : !index ? (
          <Loader size="sm" />
        ) : index.clans.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("clans.noneInTree")}
          </Text>
        ) : (
          <Stack gap="lg" role="list" aria-labelledby="tree-clans">
            {index.clans.map((clan) => (
              <ClanRow
                key={clan.id}
                clan={clan}
                count={index.count(clan.id)}
                onDelete={() => {
                  setError(null);
                  setDeleting(clan);
                }}
              />
            ))}
          </Stack>
        )}
        <Text size="sm" c="dimmed">
          {t("clans.hint")}
        </Text>
      </Stack>

      <Modal
        opened={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t("clans.deleteTitle")}
      >
        {deleting && (
          <Stack>
            <Text>
              {t("clans.deleteText", {
                name: deleting.name,
                count: index?.count(deleting.id) ?? 0,
              })}
            </Text>
            {error && (
              <Text c="red" size="sm" role="alert">
                {error}
              </Text>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDeleting(null)}>
                {t("clans.cancel")}
              </Button>
              <Button color="red" loading={busy} onClick={() => void remove(deleting)}>
                {t("clans.deleteButton")}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Paper>
  );
}

function ClanRow({ clan, count, onDelete }: { clan: Clan; count: number; onDelete: () => void }) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const [name, setName] = useState(clan.name);
  const [note, setNote] = useState(clan.note);
  const [error, setError] = useState<string | null>(null);
  // Saved or undone: that field starts from what is saved, the other keeps what is being typed.
  const [saved, setSaved] = useState(clan);
  if (saved !== clan) {
    setSaved(clan);
    if (saved.name !== clan.name) setName(clan.name);
    if (saved.note !== clan.note) setNote(clan.note);
  }

  const save = async (part: Partial<ClanData>) => {
    try {
      changed(
        await clansApi.update(clan.id, {
          name: clan.name,
          color: clan.color,
          note: clan.note,
          ...part,
        }),
      );
    } catch (err) {
      setError(clanError(t, err));
    }
  };
  const saveName = () => {
    if (!name.trim() || name.trim() === clan.name) setName(clan.name);
    else void save({ name });
  };
  const saveNote = () => {
    if (note.trim() === clan.note) setNote(clan.note);
    else void save({ note });
  };

  return (
    <div className={classes.settingsRow} role="listitem">
      <LabelColorButton label={clan} onChange={(color) => void save({ color })} />
      <TextInput
        aria-label={t("clans.nameOf", { name: clan.name })}
        value={name}
        maxLength={MAX_CLAN_CHARS}
        error={error}
        onChange={(event) => {
          setName(event.currentTarget.value);
          setError(null);
        }}
        onBlur={saveName}
        onKeyDown={(event) => {
          if (event.key === "Enter") saveName();
          if (event.key === "Escape") {
            setName(clan.name);
            setError(null);
          }
        }}
      />
      <Text size="sm" c="dimmed" mt={8}>
        {t("clans.count", { count })}
      </Text>
      <ActionIcon
        variant="subtle"
        color="red"
        size="lg"
        aria-label={t("clans.delete", { name: clan.name })}
        onClick={onDelete}
      >
        <IconTrash size={16} />
      </ActionIcon>
      <Textarea
        className={classes.settingsNote}
        label={t("clans.note")}
        aria-label={t("clans.noteOf", { name: clan.name })}
        placeholder={t("clans.notePlaceholder")}
        value={note}
        maxLength={MAX_CLAN_NOTE_CHARS}
        autosize
        minRows={3}
        onChange={(event) => setNote(event.currentTarget.value)}
        onBlur={saveNote}
      />
    </div>
  );
}
