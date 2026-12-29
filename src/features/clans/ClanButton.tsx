import {
  Button,
  ColorSwatch,
  Group,
  Popover,
  Stack,
  Text,
  Textarea,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconPencil } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Clan, clansApi, MAX_CLAN_NOTE_CHARS } from "../../api/clans";
import { useNameFormat } from "../people/names";
import { labelColor } from "../relations/labelTexts";
import { useOpenTree } from "../trees/treeContext";
import { ClanBadge } from "./ClanBadge";
import { ClanHint } from "./ClanHint";
import classes from "./Clans.module.css";
import { clanError, clanOrigin } from "./clanTexts";
import type { PersonClan } from "./useClans";

function notifyNotSaved(message: string) {
  notifications.show({ color: "red", message, autoClose: 8000 });
}

/**
 * A clan of a person (spec 5.13): pointing at it shows the description, a click opens a small
 * panel where it is read in full and edited.
 */
export function ClanButton({
  item,
  size,
  maw = "100%",
}: {
  item: PersonClan;
  size?: "sm" | "md";
  maw?: string;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const { clan } = item;
  const origin = clanOrigin(item, nameFormat, t);
  const [opened, setOpened] = useState(false);
  /** The description being typed; null while only reading. */
  const [draft, setDraft] = useState<string | null>(null);
  /** Back from editing: the focus goes to the edit button, not out of the panel. */
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The description just saved, shown until the data reloads. */
  const [saved, setSaved] = useState<{ clan: Clan; note: string } | null>(null);
  const note = saved?.clan === clan ? saved.note : clan.note;
  // One click outside may come as two events; it is still one save.
  const saving = useRef(false);
  // Leaving the page may take the panel and the reason with it; then a notification tells.
  const gone = useRef(false);
  const failure = useRef<string | null>(null);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (failure.current !== null) notifyNotSaved(failure.current);
    };
  }, []);

  const stopEditing = () => {
    setDraft(null);
    setError(null);
    failure.current = null;
    setEdited(true);
  };

  /** Whether the draft is saved (or there was nothing to save). */
  const save = async (): Promise<boolean> => {
    if (saving.current) return false;
    failure.current = null;
    if (draft !== null && draft.trim() !== note) {
      saving.current = true;
      setBusy(true);
      try {
        const { name, color } = clan;
        const history = await clansApi.update(clan.id, { name, color, note: draft });
        setSaved({ clan, note: draft.trim() });
        changed(history);
      } catch (err) {
        const reason = clanError(t, err);
        setError(reason);
        const message = t("clans.noteNotSaved", { name: clan.name, error: reason });
        if (gone.current) notifyNotSaved(message);
        else failure.current = message;
        return false;
      } finally {
        saving.current = false;
        setBusy(false);
      }
    }
    return true;
  };

  // What is typed is not lost; when it cannot be saved, the panel stays with the reason.
  const close = async () => {
    if (!(await save())) return;
    setOpened(false);
    setDraft(null);
    setError(null);
    // The focus stays where the user clicked.
    setEdited(false);
  };

  return (
    <Popover
      opened={opened}
      onChange={(next) => {
        if (!next) void close();
      }}
      // While editing, Escape only gives up the changes.
      closeOnEscape={draft === null}
      position="bottom-start"
      // When it fits neither below nor above the clan, it moves over it to stay in the window.
      middlewares={{ shift: { crossAxis: true, padding: 5 }, size: { padding: 5 } }}
      shadow="md"
      width={360}
      withinPortal
      trapFocus
      returnFocus
    >
      <Tooltip
        multiline
        maw={360}
        disabled={opened}
        events={{ hover: true, focus: true, touch: false }}
        label={<ClanHint clan={{ ...clan, note }} origin={origin} />}
      >
        <Popover.Target>
          <UnstyledButton
            className={classes.target}
            maw={maw}
            onClick={() => (opened ? void close() : setOpened(true))}
          >
            <ClanBadge clan={clan} size={size} title="" />
          </UnstyledButton>
        </Popover.Target>
      </Tooltip>
      <Popover.Dropdown className={classes.panel}>
        <Stack gap="xs">
          <Group gap={8} wrap="nowrap">
            <ColorSwatch color={labelColor(clan.color)} size={14} aria-hidden />
            <Text fw={600} className={classes.note}>
              {clan.name}
            </Text>
          </Group>
          <Text size="sm" c="dimmed">
            {origin}
          </Text>
          {draft === null ? (
            <>
              {note ? (
                <Text
                  size="sm"
                  className={`${classes.note} ${classes.noteScroll}`}
                  // A long one is scrolled with the arrows.
                  tabIndex={0}
                  role="region"
                  aria-label={t("clans.noteOf", { name: clan.name })}
                >
                  {note}
                </Text>
              ) : (
                <Text size="sm" c="dimmed" fs="italic">
                  {t("clans.noNote")}
                </Text>
              )}
              <Group>
                <Button
                  variant="light"
                  size="xs"
                  leftSection={<IconPencil size={14} />}
                  data-autofocus
                  autoFocus={edited}
                  onClick={() => setDraft(note)}
                >
                  {t("clans.editNote")}
                </Button>
              </Group>
            </>
          ) : (
            <Stack
              gap="xs"
              onKeyDown={(event) => {
                if (event.key === "Escape") stopEditing();
              }}
            >
              <Textarea
                label={t("clans.note")}
                aria-label={t("clans.noteOf", { name: clan.name })}
                placeholder={t("clans.notePlaceholder")}
                value={draft}
                maxLength={MAX_CLAN_NOTE_CHARS}
                error={error}
                autosize
                minRows={4}
                maxRows={12}
                autoFocus
                readOnly={busy}
                onChange={(event) => {
                  setDraft(event.currentTarget.value);
                  setError(null);
                }}
              />
              <Group justify="flex-end" gap="xs">
                <Button variant="default" size="xs" onClick={stopEditing}>
                  {t("clans.cancel")}
                </Button>
                <Button
                  size="xs"
                  loading={busy}
                  onClick={() => {
                    void save().then((saved) => {
                      if (saved) stopEditing();
                    });
                  }}
                >
                  {t("clans.saveNote")}
                </Button>
              </Group>
            </Stack>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
