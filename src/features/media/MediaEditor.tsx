import {
  Alert,
  Anchor,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Modal,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { IconExternalLink, IconLink, IconTrash } from "@tabler/icons-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage } from "../../api/errors";
import {
  MAX_MEDIA_DESCRIPTION_CHARS,
  MAX_MEDIA_TITLE_CHARS,
  MEDIA_KINDS,
  mediaApi,
  mediaUrls,
  ownerKey,
  type LinkInfo,
  type Media,
  type MediaData,
  type MediaKind,
} from "../../api/media";
import { DateInput } from "../dates/DateInput";
import { dateToText, textToDate, useFormatDate } from "../dates/dateFormat";
import { NoteEditor } from "../notes/NoteEditor";
import { useNameFormat } from "../people/names";
import { PersonPicker } from "../people/PersonPicker";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { PlaceInput } from "../places/PlaceInput";
import { NO_PLACE, type PlaceValue } from "../places/placeValue";
import { usePlaceIndex } from "../places/usePlaceIndex";
import { useOpenTree } from "../trees/treeContext";
import { linkLabel } from "./linkLabels";
import { formatSize } from "./mediaIndex";
import { MediaThumb } from "./MediaThumb";

interface MediaEditorProps {
  opened: boolean;
  mediaId: number | null;
  onClose: () => void;
}

/** The form of a media item (spec 6.8): preview, fields, connected records. */
export function MediaEditor({ opened, mediaId, onClose }: MediaEditorProps) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={opened && mediaId !== null}
      onClose={onClose}
      size="lg"
      closeOnClickOutside={false}
      title={t("media.editTitle")}
    >
      {opened && mediaId !== null && (
        <EditorBody key={mediaId} mediaId={mediaId} onClose={onClose} />
      )}
    </Modal>
  );
}

interface FormState {
  kind: MediaKind;
  title: string;
  dateText: string;
  place: PlaceValue;
  description: string;
  note: string;
  links: LinkInfo[];
}

function EditorBody({ mediaId, onClose }: { mediaId: number; onClose: () => void }) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const formatDate = useFormatDate();
  const nameFormat = useNameFormat();
  const { index: places } = usePlaceIndex();
  const [media, setMedia] = useState<Media | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [adding, setAdding] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    mediaApi
      .get(mediaId)
      .then((loaded) => {
        if (cancelled) return;
        setMedia(loaded);
        setForm({
          kind: loaded.kind,
          title: loaded.title,
          dateText: dateToText(loaded.date, formatDate),
          place:
            loaded.place && "id" in loaded.place ? { id: loaded.place.id, text: "" } : NO_PLACE,
          description: loaded.description,
          note: loaded.note,
          links: loaded.linkInfo,
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
    // Load once per opened media item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId]);

  if (!media || !form) {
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
  const name = media.title || media.fileName;

  const run = async (action: () => Promise<void>, close = true) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (close) onClose();
      else setBusy(false);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    const typed = form.place.text.trim();
    const data: MediaData = {
      kind: form.kind,
      title: form.title,
      date: textToDate(form.dateText),
      place: form.place.id !== null ? { id: form.place.id } : typed ? { new: typed } : null,
      description: form.description,
      note: form.note,
      links: form.links.map((link) => link.owner),
    };
    void run(async () => changed(await mediaApi.update(mediaId, data)));
  };

  if (confirmDelete) {
    return (
      <Stack>
        <Title order={4}>{t("media.deleteTitle")}</Title>
        <Text>{t("media.deleteText", { name })}</Text>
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
            onClick={() => void run(async () => changed(await mediaApi.delete(mediaId)))}
          >
            {t("media.deleteConfirm")}
          </Button>
        </Group>
      </Stack>
    );
  }

  const facts = [
    media.fileName,
    formatSize(media.file.size, t),
    media.file.width && media.file.height ? `${media.file.width} × ${media.file.height}` : "",
  ].filter(Boolean);
  const linked = new Set(form.links.map((link) => ownerKey(link.owner)));

  return (
    <form onSubmit={save}>
      <Stack gap="md">
        <Stack gap={4} align="center">
          {media.file.viewable ? (
            <UnstyledButton
              onClick={() => setFullScreen(true)}
              aria-label={t("media.viewFull")}
              style={{ cursor: "zoom-in" }}
            >
              <img
                src={mediaUrls.view(media.file.key)}
                alt={name}
                style={{
                  display: "block",
                  maxWidth: "100%",
                  maxHeight: 320,
                  objectFit: "contain",
                  borderRadius: "var(--mantine-radius-sm)",
                }}
              />
            </UnstyledButton>
          ) : (
            <MediaThumb
              media={{ ...media, key: media.file.key, thumbnail: media.file.thumbnail }}
              size={160}
            />
          )}
          <Text size="xs" c="dimmed">
            {facts.join(" · ")}
          </Text>
        </Stack>

        <Group grow align="flex-start">
          <Select
            label={t("media.fields.kind")}
            data={MEDIA_KINDS.map((kind) => ({ value: kind, label: t(`media.kinds.${kind}`) }))}
            value={form.kind}
            onChange={(value) => value && update({ kind: value as MediaKind })}
            allowDeselect={false}
          />
          <TextInput
            label={t("media.fields.title")}
            placeholder={media.fileName}
            value={form.title}
            onChange={(event) => update({ title: event.currentTarget.value })}
            maxLength={MAX_MEDIA_TITLE_CHARS}
            data-autofocus
          />
        </Group>
        <DateInput
          label={t("media.fields.date")}
          value={form.dateText}
          onChange={(dateText) => update({ dateText })}
        />
        {places && (
          <PlaceInput
            label={t("media.fields.place")}
            value={form.place}
            onChange={(place) => update({ place })}
            index={places}
          />
        )}
        <Textarea
          label={t("media.fields.description")}
          value={form.description}
          onChange={(event) => update({ description: event.currentTarget.value })}
          maxLength={MAX_MEDIA_DESCRIPTION_CHARS}
          autosize
          minRows={1}
          maxRows={4}
        />
        <NoteEditor
          label={t("notes.title")}
          value={form.note}
          onChange={(note) => update({ note })}
        />

        <Stack gap="xs">
          <Title order={5}>{t("media.linkedWith")}</Title>
          {form.links.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("media.notLinked")}
            </Text>
          ) : (
            <Stack gap={4} role="list" aria-label={t("media.linkedWith")}>
              {form.links.map((link) => {
                const label = linkLabel(link, t, nameFormat, formatDate);
                return (
                  <Group key={label.key} gap="xs" wrap="nowrap" role="listitem">
                    {label.to ? (
                      <Anchor component={Link} to={label.to} size="sm" onClick={onClose}>
                        {label.text}
                      </Anchor>
                    ) : (
                      <Text size="sm">{label.text}</Text>
                    )}
                    <CloseButton
                      size="sm"
                      aria-label={t("media.unlinkFrom", { name: label.text })}
                      onClick={() =>
                        update({
                          links: form.links.filter((other) => ownerKey(other.owner) !== label.key),
                        })
                      }
                    />
                  </Group>
                );
              })}
            </Stack>
          )}
          {adding ? (
            <LinkAdder
              linked={linked}
              onAdd={(link) => {
                update({ links: [...form.links, link] });
                setAdding(false);
              }}
              onCancel={() => setAdding(false)}
            />
          ) : (
            <Group>
              <Button
                variant="light"
                size="xs"
                leftSection={<IconLink size={14} />}
                onClick={() => setAdding(true)}
              >
                {t("media.linkPerson")}
              </Button>
            </Group>
          )}
        </Stack>

        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}

        <Group justify="space-between">
          <Group gap="xs">
            <Button
              variant="subtle"
              color="red"
              leftSection={<IconTrash size={16} />}
              onClick={() => setConfirmDelete(true)}
              disabled={busy}
            >
              {t("media.delete")}
            </Button>
            <Button
              variant="subtle"
              leftSection={<IconExternalLink size={16} />}
              onClick={() => void run(() => mediaApi.open(mediaId), false)}
              disabled={busy}
            >
              {t("media.open")}
            </Button>
          </Group>
          <Group>
            <Button variant="default" onClick={onClose} disabled={busy}>
              {t("person.cancel")}
            </Button>
            <Button type="submit" loading={busy}>
              {t("person.save")}
            </Button>
          </Group>
        </Group>
      </Stack>

      <Modal
        opened={fullScreen}
        onClose={() => setFullScreen(false)}
        fullScreen
        title={name}
        styles={{ body: { height: "calc(100% - 60px)" } }}
      >
        <UnstyledButton
          onClick={() => setFullScreen(false)}
          aria-label={t("media.closeFull")}
          style={{ width: "100%", height: "100%", cursor: "zoom-out" }}
        >
          <img
            src={mediaUrls.view(media.file.key)}
            alt={name}
            style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
          />
        </UnstyledButton>
      </Modal>
    </form>
  );
}

/** Connects the media item with a person, one of their events or couples (spec 6.8). */
function LinkAdder({
  linked,
  onAdd,
  onCancel,
}: {
  linked: ReadonlySet<string>;
  onAdd: (link: LinkInfo) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const people = usePeopleIndex();
  const formatDate = useFormatDate();
  const nameFormat = useNameFormat();
  const [personId, setPersonId] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<{ personId: number; targets: LinkInfo[] } | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const targets = loaded && loaded.personId === personId ? loaded.targets : null;

  useEffect(() => {
    if (personId === null) return;
    let cancelled = false;
    mediaApi
      .linkTargets(personId)
      .then((list) => {
        if (cancelled) return;
        setLoaded({ personId, targets: list });
        setChosen(
          list.map((target) => ownerKey(target.owner)).find((key) => !linked.has(key)) ?? null,
        );
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
    // `linked` only picks the first free target when the targets arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personId]);

  const options = useMemo(
    () =>
      (targets ?? []).map((target) => ({
        value: ownerKey(target.owner),
        label:
          "person" in target.owner
            ? t("media.links.thePerson")
            : linkLabel(target, t, nameFormat, formatDate).text,
        disabled: linked.has(ownerKey(target.owner)),
      })),
    [targets, linked, t, nameFormat, formatDate],
  );

  if (!people) return <Loader size="sm" />;
  const target = targets?.find((item) => ownerKey(item.owner) === chosen);

  return (
    <Stack
      gap="xs"
      p="sm"
      style={{
        border: "1px solid var(--mantine-color-default-border)",
        borderRadius: "var(--mantine-radius-sm)",
      }}
    >
      <PersonPicker
        label={t("media.linkWho")}
        value={personId}
        onChange={(id) => {
          setPersonId(id);
          setChosen(null);
        }}
        people={people}
      />
      {targets && (
        <Select
          label={t("media.linkWhat")}
          data={options}
          value={chosen}
          onChange={setChosen}
          allowDeselect={false}
        />
      )}
      {error !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      )}
      <Group justify="flex-end" gap="xs">
        <Button variant="default" size="xs" onClick={onCancel}>
          {t("person.cancel")}
        </Button>
        <Button size="xs" disabled={!target} onClick={() => target && onAdd(target)}>
          {t("media.link")}
        </Button>
      </Group>
    </Stack>
  );
}
