import { Anchor, Checkbox, Group, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconBook, IconUser } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage } from "../../api/errors";
import { tasksApi, type Task } from "../../api/tasks";
import { useFormatDate } from "../dates/dateFormat";
import type { PeopleIndex } from "../people/usePeopleIndex";
import type { SourceIndex } from "../sources/useSourceIndex";
import { useOpenTree } from "../trees/treeContext";
import { dayOf } from "./taskRows";

interface TaskRowProps {
  task: Task;
  onEdit: () => void;
  /** For the people and sources of the task, with the date; left out in a profile. */
  details?: { people: PeopleIndex | null; sources: SourceIndex | null };
}

/** A task with its "done" box; the title opens the form (spec 7.6). */
export function TaskRow({ task, onEdit, details }: TaskRowProps) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const formatDate = useFormatDate();
  const done = task.doneAt !== null;

  const toggle = async () => {
    try {
      changed(await tasksApi.setDone(task.id, !done));
    } catch (err) {
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 });
    }
  };

  return (
    <Group align="flex-start" wrap="nowrap" gap="sm" role="listitem">
      <Checkbox
        mt={2}
        checked={done}
        onChange={() => void toggle()}
        aria-label={t("tasks.markDone", { title: task.title })}
      />
      <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Anchor
          component="button"
          type="button"
          ta="left"
          size="sm"
          fw={500}
          c={done ? "dimmed" : undefined}
          td={done ? "line-through" : undefined}
          onClick={onEdit}
        >
          {task.title}
        </Anchor>
        {task.description && (
          <Text size="sm" c="dimmed" lineClamp={details ? 3 : 2} style={{ whiteSpace: "pre-line" }}>
            {task.description}
          </Text>
        )}
        {details && (
          <Group gap="sm" wrap="wrap">
            {task.people.map((id) => (
              <Anchor
                key={`p${id}`}
                component={Link}
                to={`/people/${id}`}
                size="xs"
                style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                <IconUser size={12} />
                {details.people?.byId.get(id)?.name ?? t("people.unnamed")}
              </Anchor>
            ))}
            {task.sources.map((id) => (
              <Anchor
                key={`s${id}`}
                component={Link}
                to={`/sources?source=${id}`}
                size="xs"
                style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                <IconBook size={12} />
                {details.sources?.byId.get(id)?.source.title ?? ""}
              </Anchor>
            ))}
            <Text size="xs" c="dimmed">
              {task.doneAt !== null
                ? t("tasks.completed", { date: formatDate(dayOf(task.doneAt)) })
                : t("tasks.added", { date: formatDate(dayOf(task.createdAt)) })}
            </Text>
          </Group>
        )}
      </Stack>
    </Group>
  );
}
