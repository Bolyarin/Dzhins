import { Center, Loader, Paper, Stack, Text, Title } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router";
import type { TreeNavItem } from "../../layout/navItems";
import { useOpenTree } from "./treeContext";

/**
 * A view of the open tree. For now every view is a placeholder that says in which
 * step of the plan it arrives; the steps replace these one by one.
 */
export function TreeViewPage({ item }: { item: TreeNavItem }) {
  const { t } = useTranslation();
  const { tree, ready } = useOpenTree();

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  return (
    <Stack gap="lg" maw={900}>
      <Title order={2}>{t(`nav.${item.key}`)}</Title>
      <Paper withBorder p="xl">
        <Text c="dimmed">{t("tree.viewComingSoon", { step: item.step })}</Text>
      </Paper>
    </Stack>
  );
}
