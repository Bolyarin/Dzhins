import { ActionIcon, Badge, Button, Group, Menu, Paper, Stack, Text } from "@mantine/core";
import {
  IconCopy,
  IconDots,
  IconFolderOpen,
  IconHistory,
  IconListDetails,
  IconPencil,
  IconTrash,
  IconTrees,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { TreeListItem } from "../../api/trees";
import { currentLanguage } from "../../i18n";

export interface TreeRowActions {
  open: (tree: TreeListItem) => void;
  close: () => void;
  rename: (tree: TreeListItem) => void;
  duplicate: (tree: TreeListItem) => void;
  backups: (tree: TreeListItem) => void;
  reveal: (tree: TreeListItem) => void;
  forget: (tree: TreeListItem) => void;
  delete: (tree: TreeListItem) => void;
}

function formatDate(millis: number): string {
  const locale = currentLanguage() === "bg" ? "bg-BG" : "en-GB";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
    millis,
  );
}

export function TreeRow({ tree, actions }: { tree: TreeListItem; actions: TreeRowActions }) {
  const { t } = useTranslation();
  const { exists, isOpen } = tree;

  return (
    <Paper
      withBorder
      p="md"
      role="listitem"
      aria-label={tree.name}
      style={{ opacity: exists ? 1 : 0.7 }}
      bg={isOpen ? "var(--mantine-primary-color-light)" : undefined}
    >
      <Group justify="space-between" wrap="nowrap">
        <Group gap="md" wrap="nowrap" style={{ minWidth: 0 }}>
          <IconTrees size={32} stroke={1.4} color="var(--mantine-primary-color-filled)" />
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Group gap="xs" wrap="nowrap">
              <Text fw={600} truncate>
                {tree.name}
              </Text>
              {isOpen && <Badge variant="filled">{t("home.isOpen")}</Badge>}
              {!exists && <Badge color="red">{t("home.missing")}</Badge>}
            </Group>
            <Text size="xs" c="dimmed" truncate title={tree.folder}>
              {tree.folder}
            </Text>
            <Text size="xs" c="dimmed">
              {tree.lastOpened === null
                ? t("home.neverOpened")
                : t("home.lastOpened", { date: formatDate(tree.lastOpened) })}
            </Text>
          </Stack>
        </Group>

        <Group gap="xs" wrap="nowrap">
          {isOpen ? (
            <Button variant="default" onClick={actions.close}>
              {t("home.close")}
            </Button>
          ) : (
            <Button onClick={() => actions.open(tree)} disabled={!exists}>
              {t("home.open")}
            </Button>
          )}
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="lg"
                aria-label={t("home.actionsFor", { name: tree.name })}
              >
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<IconPencil size={16} />}
                disabled={isOpen || !exists}
                onClick={() => actions.rename(tree)}
              >
                {t("home.rename")}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconCopy size={16} />}
                disabled={!exists}
                onClick={() => actions.duplicate(tree)}
              >
                {t("home.duplicate")}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconHistory size={16} />}
                onClick={() => actions.backups(tree)}
              >
                {t("home.backups")}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconFolderOpen size={16} />}
                disabled={!exists}
                onClick={() => actions.reveal(tree)}
              >
                {t("home.reveal")}
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item
                leftSection={<IconListDetails size={16} />}
                disabled={isOpen}
                onClick={() => actions.forget(tree)}
              >
                {t("home.forget")}
              </Menu.Item>
              <Menu.Item
                color="red"
                leftSection={<IconTrash size={16} />}
                disabled={isOpen || !exists}
                onClick={() => actions.delete(tree)}
              >
                {t("home.delete")}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </Group>
    </Paper>
  );
}
