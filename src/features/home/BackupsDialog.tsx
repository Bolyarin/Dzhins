import { Alert, Badge, Button, Center, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import { IconAlertCircle, IconHistory } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import { treesApi, type BackupInfo, type TreeListItem } from "../../api/trees";
import { formatSize } from "../media/mediaIndex";

interface BackupsDialogProps {
  tree: TreeListItem;
  onClose: () => void;
  /** Starts restoring a backup (asks for the new tree's name). */
  onRestore: (backup: BackupInfo) => void;
}

/** The backups of a tree, newest first, each with "Restore" (spec 4.3). */
export function BackupsDialog({ tree, onClose, onRestore }: BackupsDialogProps) {
  const { t, i18n } = useTranslation();
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    treesApi
      .listBackups(tree.path)
      .then((list) => {
        if (!cancelled) setBackups(list);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(failure);
      });
    return () => {
      cancelled = true;
    };
  }, [tree.path]);

  const when = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <Modal opened onClose={onClose} size="lg" title={t("backups.title", { name: tree.name })}>
      <Stack>
        {error !== null && (
          <Alert color="red" icon={<IconAlertCircle size={18} />} role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}
        {backups === null && error === null ? (
          <Center h={100}>
            <Loader />
          </Center>
        ) : backups?.length === 0 ? (
          <Text c="dimmed">{t("backups.none")}</Text>
        ) : (
          <Stack gap="xs" role="list" aria-label={t("backups.title", { name: tree.name })}>
            {backups?.map((backup) => (
              <Group
                key={backup.path}
                justify="space-between"
                wrap="nowrap"
                role="listitem"
                aria-label={backup.fileName}
              >
                <Stack gap={0} miw={0}>
                  <Group gap="xs">
                    <Text size="sm" fw={500}>
                      {when.format(new Date(backup.modified))}
                    </Text>
                    {backup.beforeUpgrade && (
                      <Badge size="xs" variant="light" color="orange">
                        {t("backups.beforeUpgrade")}
                      </Badge>
                    )}
                    {backup.beforeMerge && (
                      <Badge size="xs" variant="light" color="orange">
                        {t("backups.beforeMerge")}
                      </Badge>
                    )}
                    {backup.beforeAdd && (
                      <Badge size="xs" variant="light" color="orange">
                        {t("backups.beforeAdd")}
                      </Badge>
                    )}
                    {backup.inSecondFolder && (
                      <Badge size="xs" variant="light">
                        {t("backups.secondFolder")}
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed" truncate="end" title={backup.path}>
                    {backup.fileName} · {formatSize(backup.size, t)}
                  </Text>
                </Stack>
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconHistory size={14} />}
                  onClick={() => onRestore(backup)}
                >
                  {t("backups.restore")}
                </Button>
              </Group>
            ))}
          </Stack>
        )}
        <Text size="xs" c="dimmed">
          {t("backups.hint")}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t("backups.close")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
