import { Alert, Button, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  duplicatesApi,
  type DuplicateKind,
  type DuplicatePair,
  type MergeBoth,
  type PersonMerge,
  type PlaceMerge,
  type SourceMerge,
} from "../../api/duplicates";
import { errorMessage } from "../../api/errors";
import type { HistoryState } from "../../api/history";
import { peopleApi, type EventData, type Person } from "../../api/people";
import { placesApi, type Place } from "../../api/places";
import { sourcesApi, type RepositorySummary, type Source } from "../../api/sources";
import { useFormatDate } from "../dates/dateFormat";
import { PersonAvatar } from "../media/PersonAvatar";
import { formatName, useNameFormat } from "../people/names";
import { usePlaceIndex } from "../places/usePlaceIndex";
import { useOpenTree } from "../trees/treeContext";
import { MergeChoices, type MergeRow } from "./MergeChoices";
import { noteText } from "./noteText";

interface FormProps {
  pair: DuplicatePair;
  onDone: () => void;
}

/** The merge form of a kind of records (spec 7.2). */
export function MergeForm({ kind, ...props }: FormProps & { kind: DuplicateKind }) {
  switch (kind) {
    case "person":
      return <PersonMergeForm {...props} />;
    case "place":
      return <PlaceMergeForm {...props} />;
    case "source":
      return <SourceMergeForm {...props} />;
  }
}

/** Loads both records, then shows the choices and merges. */
function useMergeForm<T, C>(
  pair: DuplicatePair,
  load: (id: number) => Promise<T>,
  defaults: (first: T, second: T) => C,
) {
  const [records, setRecords] = useState<[T, T] | null>(null);
  const [choice, setChoice] = useState<C | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all([load(pair.first), load(pair.second)])
      .then(([first, second]) => {
        if (cancelled) return;
        setRecords([first, second]);
        setChoice(defaults(first, second));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
    // The pair is fixed for the life of the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { records, choice, setChoice, error };
}

function MergeLayout({
  kind,
  error,
  ready,
  children,
  onMerge,
  onDone,
}: {
  kind: DuplicateKind;
  error: unknown;
  ready: boolean;
  children: ReactNode;
  onMerge: () => Promise<HistoryState>;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const merge = async () => {
    setBusy(true);
    setFailure(null);
    try {
      changed(await onMerge());
      notifications.show({ message: t("duplicates.merged"), autoClose: 3000 });
      onDone();
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  };
  const shown = failure ?? error;
  return (
    <Stack>
      {shown !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, shown)}
        </Alert>
      )}
      {!ready ? (
        error === null && (
          <Center h={120}>
            <Loader />
          </Center>
        )
      ) : (
        <>
          {children}
          <Text size="sm" c="dimmed">
            {t(`duplicates.together.${kind}`)}
          </Text>
          <Text size="sm" c="dimmed">
            {t("duplicates.backup")}
          </Text>
        </>
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={onDone}>
          {t("duplicates.cancel")}
        </Button>
        <Button color="orange" onClick={() => void merge()} loading={busy} disabled={!ready}>
          {t("duplicates.mergeButton")}
        </Button>
      </Group>
    </Stack>
  );
}

function both(a: string, b: string): boolean {
  return a.trim() !== "" && b.trim() !== "" && a.trim() !== b.trim();
}

function PersonMergeForm({ pair, onDone }: FormProps) {
  const { t } = useTranslation();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const { records, choice, setChoice, error } = useMergeForm(
    pair,
    peopleApi.get,
    (a: Person, b: Person): PersonMerge => ({
      name: "keep",
      sex: a.sex === "unknown" && b.sex !== "unknown" ? "other" : "keep",
      living: a.living === "auto" && b.living !== "auto" ? "other" : "keep",
      photo: !a.photo && b.photo ? "other" : "keep",
      note: "both",
      birth: "keep",
      death: "keep",
    }),
  );

  const rows: MergeRow<keyof PersonMerge>[] = [];
  if (records) {
    const [a, b] = records;
    const name = (person: Person) => formatName(person.name, nameFormat) || t("people.unnamed");
    if (JSON.stringify(a.name) !== JSON.stringify(b.name)) {
      rows.push({
        field: "name",
        label: t("duplicates.fields.name"),
        first: name(a),
        second: name(b),
      });
    }
    if (a.sex !== b.sex) {
      rows.push({
        field: "sex",
        label: t("duplicates.fields.sex"),
        first: t(`sex.${a.sex}`),
        second: t(`sex.${b.sex}`),
      });
    }
    if (a.living !== b.living) {
      rows.push({
        field: "living",
        label: t("duplicates.fields.living"),
        first: t(`status.${a.living}`),
        second: t(`status.${b.living}`),
      });
    }
    if (a.photo && b.photo && JSON.stringify(a.photo) !== JSON.stringify(b.photo)) {
      const photo = (person: Person, which: string) => (
        <Group gap="xs" wrap="nowrap">
          <PersonAvatar photo={person.photo} name="" size={48} />
          <Text size="sm">{which}</Text>
        </Group>
      );
      rows.push({
        field: "photo",
        label: t("duplicates.fields.photo"),
        first: photo(a, t("duplicates.first")),
        second: photo(b, t("duplicates.second")),
      });
    }
    if (both(a.note, b.note)) {
      rows.push({
        field: "note",
        label: t("duplicates.fields.note"),
        first: noteText(a.note),
        second: noteText(b.note),
        both: true,
      });
    }
    const dates = (person: Person, kind: EventData["kind"]) =>
      person.events
        .filter((event) => event.kind === kind)
        .map((event) => formatDate(event.date) || t("duplicates.empty"))
        .join("; ");
    for (const kind of ["birth", "death"] as const) {
      const first = dates(a, kind);
      const second = dates(b, kind);
      if (first && second) {
        rows.push({
          field: kind,
          label: t(`duplicates.fields.${kind}`),
          first,
          second,
          both: true,
        });
      }
    }
  }

  return (
    <MergeLayout
      kind="person"
      error={error}
      ready={records !== null && choice !== null}
      onMerge={() => duplicatesApi.mergePeople(pair.first, pair.second, choice as PersonMerge)}
      onDone={onDone}
    >
      {choice && (
        <MergeChoices
          rows={rows}
          choice={choice}
          onChange={(field, value: MergeBoth) => setChoice({ ...choice, [field]: value })}
        />
      )}
    </MergeLayout>
  );
}

function PlaceMergeForm({ pair, onDone }: FormProps) {
  const { t } = useTranslation();
  const { index: places } = usePlaceIndex();
  const { records, choice, setChoice, error } = useMergeForm(
    pair,
    placesApi.get,
    (a: Place, b: Place): PlaceMerge => ({
      name: "keep",
      kind: a.kind === "other" && b.kind !== "other" ? "other" : "keep",
      parent: a.parentId === null && b.parentId !== null ? "other" : "keep",
      coordinates: a.latitude === null && b.latitude !== null ? "other" : "keep",
      note: "both",
    }),
  );

  const rows: MergeRow<keyof PlaceMerge>[] = [];
  if (records) {
    const [a, b] = records;
    const push = (field: keyof PlaceMerge, first: string, second: string) => {
      if (first !== second) {
        rows.push({ field, label: t(`duplicates.fields.${field}`), first, second });
      }
    };
    push("name", a.name, b.name);
    push("kind", t(`placeKinds.${a.kind}`), t(`placeKinds.${b.kind}`));
    const parent = (place: Place) =>
      place.parentId === null
        ? t("duplicates.parentNone")
        : (places?.byId.get(place.parentId)?.title ?? "");
    push("parent", parent(a), parent(b));
    const coordinates = (place: Place) =>
      place.latitude === null || place.longitude === null
        ? t("duplicates.empty")
        : `${place.latitude}, ${place.longitude}`;
    push("coordinates", coordinates(a), coordinates(b));
    if (both(a.note, b.note)) {
      rows.push({
        field: "note",
        label: t("duplicates.fields.note"),
        first: noteText(a.note),
        second: noteText(b.note),
        both: true,
      });
    }
  }

  return (
    <MergeLayout
      kind="place"
      error={error}
      ready={records !== null && choice !== null}
      onMerge={() => duplicatesApi.mergePlaces(pair.first, pair.second, choice as PlaceMerge)}
      onDone={onDone}
    >
      {choice && (
        <MergeChoices
          rows={rows}
          choice={choice}
          onChange={(field, value) => setChoice({ ...choice, [field]: value })}
        />
      )}
    </MergeLayout>
  );
}

function SourceMergeForm({ pair, onDone }: FormProps) {
  const { t } = useTranslation();
  const [repositories, setRepositories] = useState<RepositorySummary[]>([]);
  useEffect(() => {
    let cancelled = false;
    sourcesApi
      .listRepositories()
      .then((list) => {
        if (!cancelled) setRepositories(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const repositoryId = (source: Source) =>
    source.repository && "id" in source.repository ? source.repository.id : null;
  const { records, choice, setChoice, error } = useMergeForm(
    pair,
    sourcesApi.get,
    (a: Source, b: Source): SourceMerge => ({
      title: "keep",
      author: !a.author.trim() && b.author.trim() ? "other" : "keep",
      publication: !a.publication.trim() && b.publication.trim() ? "other" : "keep",
      repository: repositoryId(a) === null && repositoryId(b) !== null ? "other" : "keep",
      note: "both",
    }),
  );

  const rows: MergeRow<keyof SourceMerge>[] = [];
  if (records) {
    const [a, b] = records;
    const push = (field: keyof SourceMerge, first: string, second: string) => {
      if (first.trim() !== second.trim()) {
        rows.push({
          field,
          label: t(`duplicates.fields.${field}`),
          first: first || t("duplicates.empty"),
          second: second || t("duplicates.empty"),
        });
      }
    };
    push("title", a.title, b.title);
    push("author", a.author, b.author);
    push("publication", a.publication, b.publication);
    const repository = (source: Source) =>
      repositories.find((item) => item.id === repositoryId(source))?.name ?? "";
    push("repository", repository(a), repository(b));
    if (both(a.note, b.note)) {
      rows.push({
        field: "note",
        label: t("duplicates.fields.note"),
        first: noteText(a.note),
        second: noteText(b.note),
        both: true,
      });
    }
  }

  return (
    <MergeLayout
      kind="source"
      error={error}
      ready={records !== null && choice !== null}
      onMerge={() => duplicatesApi.mergeSources(pair.first, pair.second, choice as SourceMerge)}
      onDone={onDone}
    >
      {choice && (
        <MergeChoices
          rows={rows}
          choice={choice}
          onChange={(field, value) => setChoice({ ...choice, [field]: value })}
        />
      )}
    </MergeLayout>
  );
}
