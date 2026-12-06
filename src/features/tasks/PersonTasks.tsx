import { Anchor, Button, Group, Loader, Stack, Text } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { TaskEditor, type TaskEditing } from "./TaskEditor";
import { TaskRow } from "./TaskRow";
import { sortTasks } from "./taskRows";
import { useTasks } from "./useTasks";

/** The "Задачи" of a profile: the open tasks about the person (spec 7.6). */
export function PersonTasks({ personId }: { personId: number }) {
  const { t } = useTranslation();
  const { tasks } = useTasks();
  const [editing, setEditing] = useState<TaskEditing | null>(null);

  const mine = useMemo(
    () => (tasks ?? []).filter((task) => task.people.includes(personId)),
    [tasks, personId],
  );
  const open = useMemo(() => sortTasks(mine.filter((task) => task.doneAt === null)), [mine]);
  const done = mine.length - open.length;

  if (tasks === null) return <Loader size="sm" />;
  return (
    <Stack gap="sm">
      {open.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("tasks.profile.noneOpen")}
        </Text>
      ) : (
        <Stack gap="xs" role="list" aria-label={t("tasks.profile.open")}>
          {open.map((task) => (
            <TaskRow key={task.id} task={task} onEdit={() => setEditing({ kind: "edit", task })} />
          ))}
        </Stack>
      )}
      {done > 0 && (
        <Text size="sm" c="dimmed">
          {t("tasks.profile.done", { count: done })}
        </Text>
      )}
      <Group gap="md">
        <Button
          variant="light"
          size="xs"
          leftSection={<IconPlus size={14} />}
          onClick={() => setEditing({ kind: "new", people: [personId], sources: [] })}
        >
          {t("tasks.profile.add")}
        </Button>
        {mine.length > 0 && (
          <Anchor component={Link} to={`/tasks?person=${personId}`} size="sm">
            {t("tasks.profile.all")}
          </Anchor>
        )}
      </Group>
      <TaskEditor editing={editing} onClose={() => setEditing(null)} />
    </Stack>
  );
}
