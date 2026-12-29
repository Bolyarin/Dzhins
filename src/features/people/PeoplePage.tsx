import {
  Alert,
  Badge,
  Button,
  Center,
  Checkbox,
  CloseButton,
  Group,
  Loader,
  Menu,
  Paper,
  Popover,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { IconColumns, IconFlask, IconPlus, IconSearch } from "@tabler/icons-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import type { SortingState } from "@tanstack/react-table";
import { errorMessage } from "../../api/errors";
import {
  CONNECTION_MARKS,
  peopleApi,
  type ConnectionMark,
  type PersonSummary,
} from "../../api/people";
import { matchesKeys, queryKeys } from "../../lib/search";
import { useClans } from "../clans/useClans";
import { useFormatDate } from "../dates/dateFormat";
import { useStoredValue } from "../settings/preferences";
import { useOpenTree } from "../trees/treeContext";
import { SelectionBar } from "../selection/SelectionBar";
import { useLabels } from "../relations/useLabels";
import { useNameFormat } from "./names";
import { PeopleTable } from "./PeopleTable";
import { DEFAULT_SORTING, OPTIONAL_COLUMNS, peopleColumnsSetting, toRow } from "./peopleRows";
import { PersonEditor, type EditorTab } from "./PersonEditor";

/** The "People" view: the list of everyone in the tree (spec 6.3). */
export function PeoplePage() {
  const { t } = useTranslation();
  const { tree, ready, revision } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const columns = useStoredValue(peopleColumnsSetting);

  const [people, setPeople] = useState<PersonSummary[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const labels = useLabels();
  // Only people with this label (spec 6.3).
  const [labelFilter, setLabelFilter] = useState<number | null>(null);
  const { index: clans, error: clansError } = useClans();
  // Only people with this clan; in the address, so that the statistics can link to it.
  const [params, setParams] = useSearchParams();
  // Only people with this mark (spec 6.3).
  const [markFilter, setMarkFilter] = useState<ConnectionMark | null>(null);
  const navigate = useNavigate();
  const [editor, setEditor] = useState<{ personId: number | null; tab?: EditorTab } | null>(null);
  // A click on a row opens the profile (spec 6.3).
  const openProfile = useCallback(
    (personId: number) => void navigate(`/people/${personId}`),
    [navigate],
  );
  const [sorting, setSorting] = useState<SortingState>(DEFAULT_SORTING);

  // Ctrl+N comes here with `{ newPerson: <number> }` and opens the form for a new person.
  const location = useLocation();
  const newPerson = (location.state as { newPerson?: number } | null)?.newPerson;
  const [handledNewPerson, setHandledNewPerson] = useState<number | undefined>(undefined);
  if (newPerson !== undefined && newPerson !== handledNewPerson) {
    setHandledNewPerson(newPerson);
    setEditor({ personId: null });
  }
  useEffect(() => {
    // Not again when coming back to this page through the history.
    if (newPerson !== undefined) {
      void navigate(location.pathname + location.search, { replace: true, state: null });
    }
  }, [newPerson, navigate, location.pathname, location.search]);

  const path = tree?.path;
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    peopleApi
      .list()
      .then((list) => {
        if (cancelled) return;
        setPeople(list);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  const rows = useMemo(
    () =>
      (people ?? []).map((person) =>
        toRow(person, nameFormat, formatDate, labels ?? [], clans?.of(person.id)),
      ),
    [people, nameFormat, formatDate, labels, clans],
  );
  // A deleted label filters no more.
  const activeLabel =
    labelFilter !== null && labels?.some((label) => label.id === labelFilter) ? labelFilter : null;
  // Neither does an unknown clan.
  const activeClan =
    clans?.clans.find((clan) => String(clan.id) === params.get("clan"))?.id ?? null;
  const shown = useMemo(() => {
    const keys = queryKeys(deferredQuery);
    return rows.filter(
      (row) =>
        (activeLabel === null || row.person.labels.includes(activeLabel)) &&
        (activeClan === null || row.clans.some(({ clan }) => clan.id === activeClan)) &&
        (markFilter === null || row.person.connection === markFilter) &&
        (keys.length === 0 || matchesKeys(row.searchKey, keys)),
    );
  }, [rows, deferredQuery, activeLabel, activeClan, markFilter]);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  const total = rows.length;
  const filters = [activeLabel, activeClan, markFilter].filter((value) => value !== null).length;
  const filtering = queryKeys(query).length > 0 || filters > 0;
  const nobody =
    filters > 1
      ? "people.noOneFiltered"
      : activeClan !== null
        ? "clans.nobody"
        : markFilter !== null
          ? "people.noOneMarked"
          : "people.noOneLabelled";

  return (
    <Stack
      gap="md"
      h="calc(100dvh - var(--app-shell-header-height, 56px) - 2 * var(--mantine-spacing-lg))"
    >
      <Group justify="space-between" wrap="nowrap">
        <Group gap="sm" wrap="nowrap">
          <Title order={2}>{t("people.title")}</Title>
          {people && (
            <Badge variant="light" size="lg" aria-live="polite">
              {filtering
                ? t("people.shownOf", { shown: shown.length, total })
                : t("people.count", { count: total })}
            </Badge>
          )}
        </Group>
        <Group gap="xs" wrap="nowrap">
          {import.meta.env.DEV && <SampleDataMenu />}
          <ColumnPicker />
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => setEditor({ personId: null })}
          >
            {t("people.add")}
          </Button>
        </Group>
      </Group>

      <Group gap="sm">
        <TextInput
          aria-label={t("people.search")}
          placeholder={t("people.searchPlaceholder")}
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          rightSection={
            query && (
              <CloseButton aria-label={t("people.clearSearch")} onClick={() => setQuery("")} />
            )
          }
          flex="1 1 240px"
          maw={480}
        />
        {labels && labels.length > 0 && (
          <Select
            aria-label={t("labels.filter")}
            placeholder={t("labels.filterAll")}
            data={labels.map((label) => ({ value: String(label.id), label: label.name }))}
            value={activeLabel === null ? null : String(activeLabel)}
            onChange={(value) => setLabelFilter(value === null ? null : Number(value))}
            clearable
            w={200}
          />
        )}
        {clans && clans.clans.length > 0 && (
          <Select
            aria-label={t("clans.filter")}
            placeholder={t("clans.all")}
            data={clans.clans.map((clan) => ({ value: String(clan.id), label: clan.name }))}
            value={activeClan === null ? null : String(activeClan)}
            onChange={(value) =>
              setParams(
                (old) => {
                  const next = new URLSearchParams(old);
                  if (value === null) next.delete("clan");
                  else next.set("clan", value);
                  return next;
                },
                { replace: true },
              )
            }
            clearable
            w={200}
          />
        )}
        <Select
          aria-label={t("connection.filter")}
          placeholder={t("connection.filterAll")}
          data={CONNECTION_MARKS.map((mark) => ({ value: mark, label: t(`connection.${mark}`) }))}
          value={markFilter}
          onChange={setMarkFilter}
          clearable
          w={200}
        />
      </Group>

      {error !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      )}

      {clansError !== null && (
        <Alert color="red" role="alert">
          {t("clans.loadError")}
        </Alert>
      )}

      {people === null ? (
        error === null && (
          <Center h={200}>
            <Loader />
          </Center>
        )
      ) : total === 0 ? (
        <Paper withBorder p="xl">
          <Stack align="center" gap="sm">
            <Text c="dimmed">{t("people.empty")}</Text>
            <Button variant="light" onClick={() => setEditor({ personId: null })}>
              {t("people.addFirst")}
            </Button>
          </Stack>
        </Paper>
      ) : shown.length === 0 ? (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            {query.trim() ? t("people.noResults", { query: query.trim() }) : t(nobody)}
          </Text>
        </Paper>
      ) : (
        <PeopleTable
          rows={shown}
          columns={columns}
          sorting={sorting}
          onSortingChange={setSorting}
          onOpen={openProfile}
        />
      )}

      <SelectionBar />

      <PersonEditor
        opened={editor !== null}
        personId={editor?.personId ?? null}
        tab={editor?.tab}
        onClose={() => setEditor(null)}
        onOpenPerson={openProfile}
      />
    </Stack>
  );
}

/** Switches the optional columns on and off; the choice is remembered. */
function ColumnPicker() {
  const { t } = useTranslation();
  const columns = useStoredValue(peopleColumnsSetting);

  return (
    <Popover position="bottom-end" shadow="md" withinPortal>
      <Popover.Target>
        <Button variant="default" leftSection={<IconColumns size={16} />}>
          {t("people.chooseColumns")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs" role="group" aria-label={t("people.chooseColumns")}>
          {OPTIONAL_COLUMNS.map((column) => (
            <Checkbox
              key={column}
              label={t(`people.columns.${column}`)}
              checked={columns[column]}
              onChange={(event) =>
                peopleColumnsSetting.set({ ...columns, [column]: event.currentTarget.checked })
              }
            />
          ))}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Development only: fills the tree with made-up people (plan 1.2). */
function SampleDataMenu() {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const add = async (count: number) => {
    setBusy(true);
    setError(null);
    try {
      changed(await peopleApi.addSamples(count));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <Button
          variant="subtle"
          color={error === null ? "gray" : "red"}
          leftSection={<IconFlask size={16} />}
          loading={busy}
          title={error === null ? undefined : errorMessage(t, error)}
        >
          {t("people.sampleData")}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t("people.devOnly")}</Menu.Label>
        {[1000, 10000].map((count) => (
          <Menu.Item key={count} onClick={() => void add(count)}>
            {t("people.addSamples", { count })}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
