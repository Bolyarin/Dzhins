import {
  Alert,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { IconPlus, IconSearch } from "@tabler/icons-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";
import { errorMessage } from "../../api/errors";
import { matchesKeys, queryKeys } from "../../lib/search";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { useSourceIndex } from "../sources/useSourceIndex";
import { useOpenTree } from "../trees/treeContext";
import { TaskEditor, type TaskEditing } from "./TaskEditor";
import { TaskRow } from "./TaskRow";
import {
  hasStatus,
  isOfFilter,
  sortTasks,
  TASK_STATUSES,
  taskSearchKey,
  type TaskFilter,
  type TaskStatus,
} from "./taskRows";
import { useTasks } from "./useTasks";

/** The research tasks of the tree (spec 7.6). */
export function TasksPage() {
  const { tree, ready } = useOpenTree();
  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;
  return <TaskList key={tree.path} />;
}

function TaskList() {
  const { t } = useTranslation();
  // `?person=5` or `?source=7`: only the tasks about them (links from profiles and sources).
  const [params, setParams] = useSearchParams();
  const personId = Number(params.get("person")) || null;
  const sourceId = Number(params.get("source")) || null;
  const filter: TaskFilter = personId
    ? { person: personId }
    : sourceId
      ? { source: sourceId }
      : null;
  const { tasks, error } = useTasks();
  const people = usePeopleIndex();
  const { index: sources } = useSourceIndex();
  const [status, setStatus] = useState<TaskStatus>("open");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [editing, setEditing] = useState<TaskEditing | null>(null);

  const ofFilter = useMemo(
    () => (tasks ?? []).filter((task) => isOfFilter(task, filter)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, personId, sourceId],
  );
  const matching = useMemo(() => {
    const keys = queryKeys(deferredQuery);
    return keys.length === 0
      ? ofFilter
      : ofFilter.filter((task) => matchesKeys(taskSearchKey(task, people, sources), keys));
  }, [ofFilter, deferredQuery, people, sources]);
  const shown = useMemo(
    () => sortTasks(matching.filter((task) => hasStatus(task, status))),
    [matching, status],
  );
  const count = (of: TaskStatus) => matching.filter((task) => hasStatus(task, of)).length;

  const filterTitle = personId
    ? t("tasks.forPerson", { name: people?.byId.get(personId)?.name ?? "…" })
    : sourceId
      ? t("tasks.forSource", { title: sources?.byId.get(sourceId)?.source.title ?? "…" })
      : null;

  const emptyText = () => {
    if (ofFilter.length === 0) {
      return personId
        ? t("tasks.noneForPerson")
        : sourceId
          ? t("tasks.noneForSource")
          : t("tasks.none");
    }
    if (matching.length === 0) return t("tasks.noMatch");
    return status === "open" ? t("tasks.noneOpen") : t("tasks.noneDone");
  };

  return (
    <Stack gap="md" maw={860}>
      <Group justify="space-between">
        <Title order={2}>{t("tasks.title")}</Title>
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={() =>
            setEditing({
              kind: "new",
              people: personId ? [personId] : [],
              sources: sourceId ? [sourceId] : [],
            })
          }
        >
          {t("tasks.new")}
        </Button>
      </Group>

      {filterTitle && (
        <Group gap="xs">
          <Text fw={500}>{filterTitle}</Text>
          <CloseButton aria-label={t("tasks.showAll")} onClick={() => setParams({})} />
        </Group>
      )}

      <Group gap="sm" align="flex-end" wrap="wrap">
        <SegmentedControl
          aria-label={t("tasks.status")}
          value={status}
          onChange={(value) => setStatus(value as TaskStatus)}
          data={TASK_STATUSES.map((value) => ({
            value,
            label: t(`tasks.statuses.${value}`, { count: count(value) }),
          }))}
        />
        <TextInput
          style={{ flex: 1, minWidth: 220 }}
          aria-label={t("tasks.search")}
          placeholder={t("tasks.searchPlaceholder")}
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </Group>

      {error !== null && tasks === null ? (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      ) : tasks === null ? (
        <Loader size="sm" />
      ) : shown.length === 0 ? (
        <Text c="dimmed">{emptyText()}</Text>
      ) : (
        <Stack gap="xs" role="list" aria-label={t("tasks.title")}>
          {shown.map((task) => (
            <Paper key={task.id} withBorder p="sm">
              <TaskRow
                task={task}
                onEdit={() => setEditing({ kind: "edit", task })}
                details={{ people, sources }}
              />
            </Paper>
          ))}
        </Stack>
      )}

      <TaskEditor editing={editing} onClose={() => setEditing(null)} />
    </Stack>
  );
}
