import { Button, Center, Group, Paper, Stack, Text, Title, Tooltip } from "@mantine/core";
import { IconFileImport, IconFolderOpen, IconPlus, IconTrees } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";

export function HomePage() {
  const { t } = useTranslation();
  const soon = t("home.comingSoon");

  return (
    <Stack gap="lg" maw={900}>
      <Group justify="space-between">
        <Title order={2}>{t("home.title")}</Title>
        <Group gap="sm">
          <Tooltip label={soon}>
            <Button leftSection={<IconPlus size={16} />} disabled>
              {t("home.newTree")}
            </Button>
          </Tooltip>
          <Tooltip label={soon}>
            <Button variant="default" leftSection={<IconFolderOpen size={16} />} disabled>
              {t("home.openFile")}
            </Button>
          </Tooltip>
          <Tooltip label={soon}>
            <Button variant="default" leftSection={<IconFileImport size={16} />} disabled>
              {t("home.import")}
            </Button>
          </Tooltip>
        </Group>
      </Group>

      <Paper withBorder p="xl">
        <Center>
          <Stack align="center" gap="xs">
            <IconTrees size={48} stroke={1.2} color="var(--mantine-color-dimmed)" />
            <Text fw={500}>{t("home.empty")}</Text>
            <Text size="sm" c="dimmed" ta="center">
              {t("home.emptyHint")}
            </Text>
          </Stack>
        </Center>
      </Paper>
    </Stack>
  );
}
