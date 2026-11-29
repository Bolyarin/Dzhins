import {
  Alert,
  Anchor,
  Badge,
  Button,
  Center,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { IconArrowLeft, IconPencil, IconUsers } from "@tabler/icons-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { errorMessage, isAppError } from "../../api/errors";
import { peopleApi, type EventData, type Person } from "../../api/people";
import type { CitationData } from "../../api/sources";
import { useFormatDate } from "../dates/dateFormat";
import { FamilySection } from "../families/FamilySection";
import { lifespan } from "../families/relatives";
import { NoteView } from "../notes/NoteView";
import { usePlaceIndex } from "../places/usePlaceIndex";
import { useSourceIndex, type SourceIndex } from "../sources/useSourceIndex";
import { useOpenTree } from "../trees/treeContext";
import { formatName, useNameFormat } from "./names";
import { PersonEditor, type EditorTab } from "./PersonEditor";

/** The profile of a person (spec 6.6): everything about them on one page. */
export function ProfilePage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const personId = Number(id);
  const navigate = useNavigate();
  const { tree, ready, revision } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const { index: places } = usePlaceIndex();
  const { index: sources } = useSourceIndex();
  const [person, setPerson] = useState<Person | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [editor, setEditor] = useState<EditorTab | null>(null);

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

  const back = (
    <Anchor component={Link} to="/people" size="sm">
      <Group gap={4}>
        <IconArrowLeft size={14} />
        {t("profile.back")}
      </Group>
    </Anchor>
  );

  if (error !== null) {
    return (
      <Stack>
        {back}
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
  const birth = person.events.find((event) => event.kind === "birth")?.date;
  const death = person.events.find((event) => event.kind === "death")?.date;
  const facts = [lifespan(birth, death, t), person.sex === "unknown" ? "" : t(`sex.${person.sex}`)]
    .filter(Boolean)
    .join(" · ");
  const eventLabel = (event: EventData) =>
    event.kind === "other" && event.customKind ? event.customKind : t(`eventKinds.${event.kind}`);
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
        about: [eventLabel(event), formatDate(event.date)].filter(Boolean).join(" · "),
        citation,
      })),
    ),
  ];

  return (
    <Stack gap="lg" maw={960}>
      {back}
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Stack gap={2}>
          <Title order={2}>{name || t("people.unnamed")}</Title>
          {facts && <Text c="dimmed">{facts}</Text>}
        </Stack>
        <Group gap="xs" wrap="nowrap">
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
                aria-label={eventLabel(event)}
              >
                <Stack gap={4}>
                  <Group gap="sm" wrap="nowrap" align="baseline">
                    <Text fw={600} size="sm" miw={140}>
                      {eventLabel(event)}
                    </Text>
                    <Stack gap={0}>
                      {event.date && <Text size="sm">{formatDate(event.date, true)}</Text>}
                      {placeTitle(event) && (
                        <Text size="sm" c="dimmed">
                          {placeTitle(event)}
                        </Text>
                      )}
                    </Stack>
                  </Group>
                  {event.description && <Text size="sm">{event.description}</Text>}
                  {event.note && <NoteView html={event.note} />}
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

      {person.note && (
        <Section title={t("notes.title")}>
          <NoteView html={person.note} />
        </Section>
      )}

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
