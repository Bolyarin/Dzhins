import { Button, Group, Kbd, Paper, Select, SimpleGrid, Stack, Table, Text } from "@mantine/core";
import { IconFolder } from "@tabler/icons-react";
import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { pickFolder } from "../../api/dialogs";
import { treesApi } from "../../api/trees";
import { CHART_KINDS, GENERATION_CHOICES, generationSettings } from "../charts/generations";
import type { GenerationChart } from "../charts/layout";
import { treeFolderSetting } from "../trees/treeFolder";
import { useStoredValue } from "./preferences";

/** The number of generations of one chart. */
function GenerationSelect({ kind }: { kind: GenerationChart }) {
  const { t } = useTranslation();
  const setting = generationSettings[kind];
  const generations = useStoredValue(setting);
  return (
    <Select
      label={t(`nav.${kind}`)}
      data={GENERATION_CHOICES}
      value={String(generations)}
      onChange={(value) => value && setting.set(Number(value))}
      allowDeselect={false}
    />
  );
}

/** How many generations each chart shows (spec 9). */
export function ChartSettingsSection() {
  const { t } = useTranslation();
  return (
    <Paper withBorder p="lg">
      <Stack gap="xs">
        <Text fw={500}>{t("settings.generations")}</Text>
        <Text size="sm" c="dimmed">
          {t("settings.generationsHint")}
        </Text>
        <SimpleGrid cols={2}>
          {CHART_KINDS.map((kind) => (
            <GenerationSelect key={kind} kind={kind} />
          ))}
        </SimpleGrid>
      </Stack>
    </Paper>
  );
}

/** The folder for new and imported trees (spec 9). */
export function TreeFolderSection() {
  const { t } = useTranslation();
  const chosen = useStoredValue(treeFolderSetting);
  const [standard, setStandard] = useState("");

  useEffect(() => {
    let cancelled = false;
    treesApi
      .defaultFolder()
      .then((folder) => {
        if (!cancelled) setStandard(folder);
      })
      .catch((failure: unknown) => console.warn("No default folder", failure));
    return () => {
      cancelled = true;
    };
  }, []);

  const choose = async () => {
    const folder = await pickFolder(chosen ?? (standard || undefined));
    if (folder) treeFolderSetting.set(folder);
  };

  return (
    <Paper withBorder p="lg">
      <Stack gap="xs">
        <Text fw={500} id="settings-tree-folder">
          {t("settings.treeFolder")}
        </Text>
        <Text size="sm" aria-labelledby="settings-tree-folder" style={{ wordBreak: "break-all" }}>
          {chosen ?? t("settings.treeFolderDefault", { folder: standard })}
        </Text>
        <Group gap="xs">
          <Button
            variant="default"
            size="xs"
            leftSection={<IconFolder size={16} />}
            onClick={() => void choose()}
          >
            {t("settings.chooseFolder")}
          </Button>
          {chosen && (
            <Button variant="subtle" size="xs" onClick={() => treeFolderSetting.set(null)}>
              {t("settings.resetFolder")}
            </Button>
          )}
        </Group>
      </Stack>
    </Paper>
  );
}

/** The keys of each shortcut: alternatives, each a list of keys pressed together. */
const SHORTCUTS: readonly {
  action: "search" | "showInTree" | "undo" | "redo" | "newPerson" | "views" | "export" | "settings";
  keys: string[][];
}[] = [
  { action: "search", keys: [["Ctrl", "K"]] },
  { action: "showInTree", keys: [["Shift", "Enter"]] },
  { action: "undo", keys: [["Ctrl", "Z"]] },
  {
    action: "redo",
    keys: [
      ["Ctrl", "Y"],
      ["Ctrl", "Shift", "Z"],
    ],
  },
  { action: "newPerson", keys: [["Ctrl", "N"]] },
  {
    action: "views",
    keys: [
      ["Ctrl", "1 … 9"],
      ["Ctrl", "0"],
    ],
  },
  { action: "export", keys: [["Ctrl", "E"]] },
  { action: "settings", keys: [["Ctrl", ","]] },
];

/** The list of keyboard shortcuts, for reference (spec 10). */
export function ShortcutsSection() {
  const { t } = useTranslation();
  return (
    <Paper withBorder p="lg">
      <Stack gap="xs">
        <Text fw={500} id="settings-shortcuts">
          {t("settings.shortcuts")}
        </Text>
        <Table aria-labelledby="settings-shortcuts" verticalSpacing={4}>
          <Table.Tbody>
            {SHORTCUTS.map(({ action, keys }) => (
              <Table.Tr key={action}>
                <Table.Td>{t(`shortcuts.${action}`)}</Table.Td>
                <Table.Td>
                  {keys.map((combination, index) => (
                    <Fragment key={combination.join("+")}>
                      {index > 0 && " / "}
                      {combination.map((key, keyIndex) => (
                        <Fragment key={key}>
                          {keyIndex > 0 && " + "}
                          <Kbd size="xs">{key}</Kbd>
                        </Fragment>
                      ))}
                    </Fragment>
                  ))}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Text size="sm" c="dimmed">
          {t("settings.shortcutsHint")}
        </Text>
      </Stack>
    </Paper>
  );
}
