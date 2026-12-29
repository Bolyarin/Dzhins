import {
  ActionIcon,
  AppShell,
  Group,
  Kbd,
  Menu,
  NavLink,
  Text,
  TextInput,
  Tooltip,
  useComputedColorScheme,
  useMantineColorScheme,
} from "@mantine/core";
import {
  IconFileExport,
  IconFolderPlus,
  IconHome,
  IconLanguage,
  IconMoon,
  IconSearch,
  IconSettings,
  IconSun,
  IconTrees,
  IconX,
} from "@tabler/icons-react";
import { Notifications } from "@mantine/notifications";
import { spotlight } from "@mantine/spotlight";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { pickTreeOrGedcomFile } from "../api/dialogs";
import { treesApi } from "../api/trees";
import { WindowTitleSync } from "../app/WindowTitleSync";
import { QuickSearch } from "../features/search/QuickSearch";
import { AddTreeDialog } from "../features/trees/AddTreeDialog";
import { ExportDialog } from "../features/trees/ExportDialog";
import { HistoryButtons } from "../features/trees/HistoryButtons";
import { useOpenTree } from "../features/trees/treeContext";
import { useTreeFileOpening } from "../features/trees/useTreeFileOpening";
import { LANGUAGES, currentLanguage, setLanguage } from "../i18n";
import { backParent } from "./backParent";
import { BackButton } from "./BackButton";
import { TREE_NAV_ITEMS } from "./navItems";
import { useAppShortcuts } from "./useAppShortcuts";

export function AppLayout() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { tree } = useOpenTree();
  const treeOpen = tree !== null;
  const backTo = backParent(pathname, treeOpen);
  const [exporting, setExporting] = useState(false);
  /** The file to add into the open tree. */
  const [adding, setAdding] = useState<string | null>(null);
  useAppShortcuts({ treeOpen, onExport: () => setExporting(true) });
  useTreeFileOpening();

  return (
    <AppShell header={{ height: 56 }} navbar={{ width: 240, breakpoint: 0 }} padding="lg">
      <WindowTitleSync />
      <Notifications position="bottom-right" />
      {treeOpen && <QuickSearch />}
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="nowrap" w={240 - 16}>
            <IconTrees size={26} stroke={1.6} color="var(--mantine-primary-color-filled)" />
            <Text fw={700} size="lg">
              {t("app.name")}
            </Text>
          </Group>

          <Tooltip label={t("header.searchUnavailable")} disabled={treeOpen}>
            <TextInput
              aria-label={t("header.search")}
              placeholder={t("header.search")}
              leftSection={<IconSearch size={16} />}
              rightSection={<Kbd size="xs">Ctrl K</Kbd>}
              rightSectionWidth={64}
              disabled={!treeOpen}
              readOnly
              onClick={() => spotlight.open()}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") spotlight.open();
              }}
              style={{ flex: 1, maxWidth: 480 }}
              styles={{ input: { cursor: treeOpen ? "pointer" : undefined } }}
            />
          </Tooltip>

          <Group gap="xs" wrap="nowrap">
            {treeOpen && <HistoryButtons />}
            <LanguageMenu />
            <ThemeToggle />
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="xs">
        {/* Scrolls when the window is low. It reaches over the navbar padding, so that the
            scrollbar is at the edge and the focus rings are not cut off. */}
        <AppShell.Section
          grow
          data-testid="nav-scroll"
          mx="calc(var(--mantine-spacing-xs) * -1)"
          mt="calc(var(--mantine-spacing-xs) * -1)"
          p="xs"
          mb={-4}
          pb={4}
          style={{ minHeight: 0, overflowY: "auto", scrollbarWidth: "thin", scrollPaddingBlock: 4 }}
        >
          <NavLink
            component={Link}
            to="/"
            label={t("nav.trees")}
            leftSection={<IconHome size={18} />}
            active={pathname === "/"}
          />

          {tree ? (
            <Group gap={4} mt="md" mb={4} pl="sm" wrap="nowrap" justify="space-between">
              <Text size="sm" fw={600} truncate title={tree.name}>
                {tree.name}
              </Text>
              <Group gap={2} wrap="nowrap">
                <AddTreeButton onPick={setAdding} />
                <ExportButton onClick={() => setExporting(true)} />
                <CloseTreeButton />
              </Group>
            </Group>
          ) : (
            <Text size="xs" fw={600} c="dimmed" tt="uppercase" mt="md" mb={4} px="sm">
              {t("nav.treeSection")}
            </Text>
          )}
          {TREE_NAV_ITEMS.map(({ key, path, icon: ItemIcon }) => (
            <Tooltip key={key} label={t("nav.openTreeFirst")} position="right" disabled={treeOpen}>
              <div>
                <NavLink
                  component={Link}
                  to={path}
                  label={t(`nav.${key}`)}
                  leftSection={<ItemIcon size={18} />}
                  active={pathname === path || pathname.startsWith(`${path}/`)}
                  disabled={!treeOpen}
                />
              </div>
            </Tooltip>
          ))}
        </AppShell.Section>

        <AppShell.Section>
          <NavLink
            component={Link}
            to="/settings"
            label={t("nav.settings")}
            leftSection={<IconSettings size={18} />}
            active={pathname === "/settings"}
          />
        </AppShell.Section>
      </AppShell.Navbar>

      <AppShell.Main>
        {backTo !== undefined && <BackButton parent={backTo} />}
        <Outlet />
      </AppShell.Main>
      {exporting && tree && <ExportDialog tree={tree} onClose={() => setExporting(false)} />}
      {adding !== null && tree && (
        <AddTreeDialog tree={tree} path={adding} onClose={() => setAdding(null)} />
      )}
    </AppShell>
  );
}

function AddTreeButton({ onPick }: { onPick: (path: string) => void }) {
  const { t } = useTranslation();

  const pick = async () => {
    try {
      const path = await pickTreeOrGedcomFile(t("addTree.fileFilter"));
      if (path) onPick(path);
    } catch (error) {
      console.error("Could not choose a file", error);
    }
  };

  return (
    <Tooltip label={t("addTree.title")}>
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        aria-label={t("addTree.title")}
        onClick={() => void pick()}
      >
        <IconFolderPlus size={14} />
      </ActionIcon>
    </Tooltip>
  );
}

function ExportButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <Tooltip label={`${t("export.title")} (Ctrl+E)`}>
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        aria-label={t("export.title")}
        onClick={onClick}
      >
        <IconFileExport size={14} />
      </ActionIcon>
    </Tooltip>
  );
}

function CloseTreeButton() {
  const { t } = useTranslation();
  const { setTree } = useOpenTree();
  const navigate = useNavigate();

  const close = async () => {
    try {
      await treesApi.close();
      setTree(null);
    } catch (error) {
      console.error("Could not close the tree", error);
    }
    void navigate("/");
  };

  return (
    <Tooltip label={t("tree.close")}>
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        aria-label={t("tree.close")}
        onClick={() => void close()}
      >
        <IconX size={14} />
      </ActionIcon>
    </Tooltip>
  );
}

function LanguageMenu() {
  const { t } = useTranslation();
  const active = currentLanguage();

  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <Tooltip label={t("header.language")}>
          <ActionIcon variant="default" size="lg" aria-label={t("header.language")}>
            <IconLanguage size={18} />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        {LANGUAGES.map((language) => (
          <Menu.Item
            key={language}
            onClick={() => void setLanguage(language)}
            fw={language === active ? 700 : undefined}
          >
            {t(`languages.${language}`)}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

function ThemeToggle() {
  const { t } = useTranslation();
  const { setColorScheme } = useMantineColorScheme();
  const computed = useComputedColorScheme("light");

  return (
    <Tooltip label={t("header.toggleTheme")}>
      <ActionIcon
        variant="default"
        size="lg"
        aria-label={t("header.toggleTheme")}
        onClick={() => setColorScheme(computed === "dark" ? "light" : "dark")}
      >
        {computed === "dark" ? <IconSun size={18} /> : <IconMoon size={18} />}
      </ActionIcon>
    </Tooltip>
  );
}
