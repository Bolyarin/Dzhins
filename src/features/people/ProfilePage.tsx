import {
  Alert,
  Anchor,
  Badge,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Paper,
  Stack,
  Text,
  Title,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import {
  IconAffiliate,
  IconCrop,
  IconFileTypePdf,
  IconPencil,
  IconSitemap,
  IconTrash,
  IconUsers,
} from "@tabler/icons-react";
import { notifications } from "@mantine/notifications";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { errorMessage, isAppError } from "../../api/errors";
import { peopleApi, type EventData, type Person } from "../../api/people";
import { mediaApi, type MediaOwner } from "../../api/media";
import type { CitationData } from "../../api/sources";
import { ClansSection } from "../clans/ClansSection";
import { useClans } from "../clans/useClans";
import { useFormatDate } from "../dates/dateFormat";
import { FamilySection } from "../families/FamilySection";
import { lifespan } from "../families/relatives";
import { MediaStrip } from "../media/MediaStrip";
import { PersonAvatar } from "../media/PersonAvatar";
import { squareAround } from "../media/crop";
import { PhotoCropper, type CropSubject } from "../media/PhotoCropper";
import { useOwnerMedia } from "../media/useMediaList";
import { NoteView } from "../notes/NoteView";
import { usePlaceIndex } from "../places/usePlaceIndex";
import { AssociationsSection } from "../relations/AssociationsSection";
import { PersonTasks } from "../tasks/PersonTasks";
import { LabelBadges, LabelsButton } from "../relations/Labels";
import { useLabels } from "../relations/useLabels";
import { useSourceIndex, type SourceIndex } from "../sources/useSourceIndex";
import { useOpenTree } from "../trees/treeContext";
import { ConnectionBadge } from "./ConnectionBadge";
import { eventDateText, eventLabel } from "./eventText";
import { formatName, useNameFormat } from "./names";
import { PersonEditor, type EditorTab } from "./PersonEditor";

/** The profile of a person (spec 6.6): everything about them on one page. */
export function ProfilePage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const personId = Number(id);
  const navigate = useNavigate();
  const { tree, ready, revision, changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const { index: places } = usePlaceIndex();
  const { index: sources } = useSourceIndex();
  const labels = useLabels();
  const clans = useClans();
  const [person, setPerson] = useState<Person | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [editor, setEditor] = useState<EditorTab | null>(null);
  const [cropping, setCropping] = useState<(CropSubject & { mediaId: number }) | null>(null);
  // The person's own media and those of each event, in one call.
  const owners = useMemo<MediaOwner[]>(
    () =>
      person && person.id === personId
        ? [
            { person: person.id },
            ...person.events.flatMap((event) => (event.id === null ? [] : [{ event: event.id }])),
          ]
        : [],
    [person, personId],
  );
  const media = useOwnerMedia(owners);

  const path = tree?.path;
  useEffect(() => {
    if (!path || !Number.isInteger(personId)) return;
    let cancelled = false;
    peopleApi
      .get(personId)
      .then((loaded) => {
        if (cancelled) return;
        setPerson(loaded);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [path, personId, revision]);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;
  // Deleted (or undone): back to the list.
  if (!Number.isInteger(personId) || (isAppError(error) && error.code === "recordNotFound")) {
    return <Navigate to="/people" replace />;
  }

  if (error !== null) {
    return (
      <Stack>
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      </Stack>
    );
  }
  if (!person || person.id !== personId) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  const name = formatName(person.name, nameFormat);
  const mediaOf = (owner: MediaOwner) => {
    const index = owners.findIndex((other) => JSON.stringify(other) === JSON.stringify(owner));
    return media && index >= 0 ? media[index] : undefined;
  };
  const savePhoto = async (mediaId: number | null, crop?: CropSubject["crop"]) => {
    changed(
      await mediaApi.setProfilePhoto(
        person.id,
        mediaId === null || !crop ? null : { mediaId, crop },
      ),
    );
  };
  const removePhoto = () =>
    savePhoto(null).catch((err: unknown) =>
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 }),
    );
  const birth = person.events.find((event) => event.kind === "birth")?.date;
  const death = person.events.find((event) => event.kind === "death")?.date;
  const facts = [lifespan(birth, death, t), person.sex === "unknown" ? "" : t(`sex.${person.sex}`)]
    .filter(Boolean)
    .join(" · ");
  const placeTitle = (event: EventData) =>
    event.place && "id" in event.place ? (places?.byId.get(event.place.id)?.title ?? "") : "";

  // Every citation of the person with what it is about.
  const cited: { about: string; citation: CitationData }[] = [
    ...person.citations.map((citation) => ({ about: t("profile.aboutPerson"), citation })),
    ...person.nameCitations.map((citation) => ({
      about: t("profile.aboutName", { name: name || t("people.unnamed") }),
      citation,
    })),
    ...person.otherNames.flatMap((other) =>
      other.citations.map((citation) => ({
        about: t("profile.aboutName", {
          name: `${formatName(other.name, nameFormat)} (${t(`person.kinds.${other.kind}`)})`,
        }),
        citation,
      })),
    ),
    ...person.events.flatMap((event) =>
      event.citations.map((citation) => ({
        about: [eventLabel(t, event), formatDate(event.date)].filter(Boolean).join(" · "),
        citation,
      })),
    ),
  ];

  return (
    <Stack gap="lg" maw={960}>
      <Group justify="flex-end">
        <Anchor component={Link} to={`/reports?kind=profile&person=${person.id}`} size="sm">
          <Group gap={4}>
            <IconFileTypePdf size={14} />
            {t("reports.pdf")}
          </Group>
        </Anchor>
      </Group>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Group gap="md" wrap="nowrap">
          {person.photo ? (
            <Menu position="bottom-start">
              <Menu.Target>
                <UnstyledButton aria-label={t("photo.menu")} style={{ borderRadius: "50%" }}>
                  <PersonAvatar photo={person.photo} name={name} size={88} />
                </UnstyledButton>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  leftSection={<IconCrop size={16} />}
                  onClick={() => {
                    const photo = person.photo;
                    const item = mediaOf({ person: person.id })?.find(
                      (other) => other.id === photo?.mediaId,
                    );
                    if (photo) {
                      setCropping({
                        mediaId: photo.mediaId,
                        key: photo.key,
                        width: item?.width ?? null,
                        height: item?.height ?? null,
                        crop: photo.crop,
                      });
                    }
                  }}
                >
                  {t("photo.recrop")}
                </Menu.Item>
                <Menu.Item
                  color="red"
                  leftSection={<IconTrash size={16} />}
                  onClick={() => void removePhoto()}
                >
                  {t("photo.remove")}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          ) : (
            <Tooltip label={t("photo.hint")} multiline w={240}>
              <PersonAvatar photo={null} name={name} size={88} />
            </Tooltip>
          )}
          <Stack gap={2}>
            <Title order={2}>{name || t("people.unnamed")}</Title>
            {facts && <Text c="dimmed">{facts}</Text>}
            <LabelBadges ids={person.labels} labels={labels} />
            <ConnectionBadge mark={person.connection} explained />
          </Stack>
        </Group>
        <Group gap="xs" wrap="nowrap">
          <LabelsButton personId={person.id} current={person.labels} labels={labels} />
          <Button
            variant="default"
            leftSection={<IconSitemap size={16} />}
            component={Link}
            to={`/family/${person.id}`}
          >
            {t("nav.family")}
          </Button>
          <Button
            variant="default"
            leftSection={<IconAffiliate size={16} />}
            component={Link}
            to={`/relationship?a=${person.id}`}
          >
            {t("nav.relationship")}
          </Button>
          <Button
            variant="default"
            leftSection={<IconUsers size={16} />}
            onClick={() => setEditor("family")}
          >
            {t("profile.editFamily")}
          </Button>
          <Button leftSection={<IconPencil size={16} />} onClick={() => setEditor("data")}>
            {t("profile.edit")}
          </Button>
        </Group>
      </Group>

      <Section title={t("clans.title")}>
        <ClansSection
          // Another person: the form for a new clan starts empty.
          key={person.id}
          personId={person.id}
          name={name || t("people.unnamed")}
          clans={clans}
        />
      </Section>

      {person.otherNames.length > 0 && (
        <Section title={t("person.otherNames")}>
          <Stack gap={4}>
            {person.otherNames.map((other, index) => (
              <Group key={other.id ?? index} gap="xs">
                <Text size="sm">{formatName(other.name, nameFormat) || t("people.unnamed")}</Text>
                <Badge variant="light" color="gray" size="sm">
                  {t(`person.kinds.${other.kind}`)}
                </Badge>
                {other.date && (
                  <Text size="xs" c="dimmed">
                    {formatDate(other.date)}
                  </Text>
                )}
              </Group>
            ))}
          </Stack>
        </Section>
      )}

      <Section title={t("events.title")}>
        {person.events.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("events.none")}
          </Text>
        ) : (
          <Stack gap="sm">
            {person.events.map((event, index) => (
              <Paper
                key={event.id ?? index}
                withBorder
                p="sm"
                role="article"
                aria-label={eventLabel(t, event)}
              >
                <Stack gap={4}>
                  <Group gap="sm" wrap="nowrap" align="baseline">
                    <Text fw={600} size="sm" miw={140}>
                      {eventLabel(t, event)}
                    </Text>
                    <Stack gap={0}>
                      {(event.date || event.registered) && (
                        <Text size="sm">{eventDateText(t, formatDate, event, true)}</Text>
                      )}
                      {placeTitle(event) && (
                        <Text size="sm" c="dimmed">
                          {placeTitle(event)}
                        </Text>
                      )}
                    </Stack>
                  </Group>
                  {event.description && <Text size="sm">{event.description}</Text>}
                  {event.note && <NoteView html={event.note} />}
                  {event.id !== null && (
                    <MediaStrip
                      owner={{ event: event.id }}
                      media={mediaOf({ event: event.id }) ?? []}
                      label={eventLabel(t, event)}
                      compact
                    />
                  )}
                  {sources && event.citations.length > 0 && (
                    <Stack gap={2} mt={4}>
                      {event.citations.map((citation, position) => (
                        <CitationLine
                          key={citation.id ?? position}
                          citation={citation}
                          sources={sources}
                        />
                      ))}
                    </Stack>
                  )}
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}
      </Section>

      <Section title={t("person.tabs.family")}>
        <FamilySection
          personId={person.id}
          name={person.name}
          readOnly
          onOpenPerson={(other) => void navigate(`/people/${other}`)}
          onAdd={() => setEditor("family")}
          onEditFamily={() => setEditor("family")}
        />
      </Section>

      <Section title={t("relations.title")}>
        <AssociationsSection personId={person.id} />
      </Section>

      <Section title={t("media.title")}>
        <MediaStrip
          owner={{ person: person.id }}
          media={mediaOf({ person: person.id }) ?? []}
          label={name || t("people.unnamed")}
          onMakeProfilePhoto={(item) =>
            setCropping({
              mediaId: item.id,
              key: item.key,
              width: item.width,
              height: item.height,
              // The current crop, or a square around where the person is marked.
              crop:
                person.photo?.mediaId === item.id
                  ? person.photo.crop
                  : item.tag
                    ? squareAround(item.tag, item.width, item.height)
                    : undefined,
            })
          }
        />
      </Section>

      <Section title={t("citations.title")}>
        {cited.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("profile.noSources")}
          </Text>
        ) : (
          sources && (
            <Stack gap="xs">
              {cited.map(({ about, citation }, index) => (
                <Stack key={citation.id ?? index} gap={0}>
                  <Text size="xs" c="dimmed">
                    {about}
                  </Text>
                  <CitationLine citation={citation} sources={sources} />
                </Stack>
              ))}
            </Stack>
          )
        )}
      </Section>

      <Section title={t("tasks.title")}>
        <PersonTasks personId={person.id} />
      </Section>

      {person.note && (
        <Section title={t("notes.title")}>
          <NoteView html={person.note} />
        </Section>
      )}

      <PhotoCropper
        subject={cropping}
        onClose={() => setCropping(null)}
        onSave={(crop) => (cropping ? savePhoto(cropping.mediaId, crop) : Promise.resolve())}
      />

      <PersonEditor
        opened={editor !== null}
        personId={person.id}
        tab={editor ?? "data"}
        onClose={() => setEditor(null)}
        onOpenPerson={(other) => {
          void navigate(`/people/${other}`);
          setEditor("family");
        }}
      />
    </Stack>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={4}>{title}</Title>
        {children}
      </Stack>
    </Paper>
  );
}

/** "Регистър за ражданията · с. 12 · първичен", the title leading to the source. */
function CitationLine({ citation, sources }: { citation: CitationData; sources: SourceIndex }) {
  const { t } = useTranslation();
  const formatDate = useFormatDate();
  const sourceId = "id" in citation.source ? citation.source.id : null;
  const title =
    sourceId === null
      ? "new" in citation.source
        ? citation.source.new
        : ""
      : (sources.byId.get(sourceId)?.source.title ?? "");
  const details = [
    citation.page,
    formatDate(citation.date),
    citation.reliability === null ? "" : t(`citations.reliabilities.${citation.reliability}`),
    citation.note,
  ].filter(Boolean);
  return (
    <Group gap={6} wrap="wrap">
      {sourceId === null ? (
        <Text size="sm">{title}</Text>
      ) : (
        <Anchor component={Link} to={`/sources?source=${sourceId}`} size="sm">
          {title}
        </Anchor>
      )}
      {details.length > 0 && (
        <Text size="sm" c="dimmed">
          · {details.join(" · ")}
        </Text>
      )}
    </Group>
  );
}
