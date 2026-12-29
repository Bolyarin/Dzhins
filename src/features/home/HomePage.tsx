import { Alert, Button, Center, Group, Loader, Paper, Stack, Text, Title } from "@mantine/core";
import {
  IconAlertCircle,
  IconFileImport,
  IconFolderOpen,
  IconHistory,
  IconPlus,
  IconTrees,
} from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { pickGedcomFile, pickTreeFile } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import type { ImportReport } from "../../api/gedcom";
import { treesApi, type RestoreSuggestion, type TreeListItem } from "../../api/trees";
import { useOpenTree } from "../trees/treeContext";
import { BackupsDialog } from "./BackupsDialog";
import { ImportDialog } from "./ImportDialog";
import { ImportReportDialog } from "./ImportReportDialog";
import { DeleteTreeDialog, NewTreeDialog, TreeNameDialog } from "./TreeDialogs";
import { TreeRow, type TreeRowActions } from "./TreeRow";

type Dialog =
  | { kind: "new" }
  | { kind: "rename" | "duplicate" | "delete" | "backups"; tree: TreeListItem }
  | { kind: "restore"; backup: string; suggestion: RestoreSuggestion }
  | { kind: "import"; path: string }
  | { kind: "importReport"; name: string; report: ImportReport }
  | null;

/** "30.11.2026", for the name of a restored tree. */
function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`;
}

export function HomePage() {
  const { t } = useTranslation();
  const { setTree } = useOpenTree();
  const [trees, setTrees] = useState<TreeListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  // Bumped after every change to reload the list.
  const [listVersion, setListVersion] = useState(0);
  const reload = () => setListVersion((version) => version + 1);

  useEffect(() => {
    let cancelled = false;
    treesApi
      .list()
      .then((list) => {
        if (!cancelled) setTrees(list);
      })
      .catch((failure: unknown) => {
        if (cancelled) return;
        setTrees([]);
        setError(errorMessage(t, failure));
      });
    return () => {
      cancelled = true;
    };
  }, [listVersion, t]);

  /** Runs an action from the list; its error is shown above the list. */
  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(errorMessage(t, failure));
    }
    reload();
  };

  const openFile = () =>
    run(async () => {
      const path = await pickTreeFile(t("home.fileFilter"));
      if (path) setTree(await treesApi.open(path));
    });

  /** Asks for the name of the new tree a backup becomes (spec 4.3). */
  const restoreFrom = (backup: string) =>
    run(async () => {
      const suggestion = await treesApi.restoreSuggestion(backup);
      setDialog({ kind: "restore", backup, suggestion });
    });

  const restoreFile = () =>
    run(async () => {
      const path = await pickTreeFile(t("home.fileFilter"));
      if (path) await restoreFrom(path);
    });

  const importFile = () =>
    run(async () => {
      const path = await pickGedcomFile(t("import.fileFilter"));
      if (path) setDialog({ kind: "import", path });
    });

  const actions: TreeRowActions = {
    open: (tree) => void run(async () => setTree(await treesApi.open(tree.path))),
    close: () =>
      void run(async () => {
        await treesApi.close();
        setTree(null);
      }),
    rename: (tree) => setDialog({ kind: "rename", tree }),
    duplicate: (tree) => setDialog({ kind: "duplicate", tree }),
    backups: (tree) => setDialog({ kind: "backups", tree }),
    reveal: (tree) => void run(() => treesApi.reveal(tree.path)),
    forget: (tree) => void run(() => treesApi.forget(tree.path)),
    delete: (tree) => setDialog({ kind: "delete", tree }),
  };

  const closeDialog = () => setDialog(null);

  return (
    <Stack gap="lg" maw={900}>
      <Group justify="space-between">
        <Title order={2}>{t("home.title")}</Title>
        <Group gap="sm">
          <Button leftSection={<IconPlus size={16} />} onClick={() => setDialog({ kind: "new" })}>
            {t("home.newTree")}
          </Button>
          <Button
            variant="default"
            leftSection={<IconFolderOpen size={16} />}
            onClick={() => void openFile()}
          >
            {t("home.openFile")}
          </Button>
          <Button
            variant="default"
            leftSection={<IconHistory size={16} />}
            onClick={() => void restoreFile()}
          >
            {t("home.restore")}
          </Button>
          <Button
            variant="default"
            leftSection={<IconFileImport size={16} />}
            onClick={() => void importFile()}
          >
            {t("home.import")}
          </Button>
        </Group>
      </Group>

      {error && (
        <Alert
          color="red"
          icon={<IconAlertCircle size={18} />}
          role="alert"
          withCloseButton
          closeButtonLabel={t("home.dismiss")}
          onClose={() => setError(null)}
        >
          {error}
        </Alert>
      )}

      {trees === null ? (
        <Center h={120}>
          <Loader />
        </Center>
      ) : trees.length === 0 ? (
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
      ) : (
        <Stack gap="sm" role="list" aria-label={t("home.title")}>
          {trees.map((tree) => (
            <TreeRow key={tree.path} tree={tree} actions={actions} />
          ))}
        </Stack>
      )}

      {dialog?.kind === "new" && (
        <NewTreeDialog
          onClose={closeDialog}
          onCreate={async (folder, name) => {
            setTree(await treesApi.create(folder, name));
            reload();
          }}
        />
      )}
      {dialog?.kind === "rename" && (
        <TreeNameDialog
          title={t("treeDialog.renameTitle")}
          submitLabel={t("treeDialog.renameSubmit")}
          initialName={dialog.tree.name}
          onClose={closeDialog}
          onSubmit={async (name) => {
            await treesApi.rename(dialog.tree.path, name);
            reload();
          }}
        />
      )}
      {dialog?.kind === "duplicate" && (
        <TreeNameDialog
          title={t("treeDialog.duplicateTitle")}
          submitLabel={t("treeDialog.duplicateSubmit")}
          initialName={t("treeDialog.copyName", { name: dialog.tree.name })}
          onClose={closeDialog}
          onSubmit={async (name) => {
            await treesApi.duplicate(dialog.tree.path, name);
            reload();
          }}
        />
      )}
      {dialog?.kind === "backups" && (
        <BackupsDialog
          tree={dialog.tree}
          onClose={closeDialog}
          onRestore={(backup) => void restoreFrom(backup.path)}
        />
      )}
      {dialog?.kind === "restore" && (
        <TreeNameDialog
          title={t("backups.restoreTitle")}
          submitLabel={t("backups.restore")}
          description={t("backups.restoreHint", { folder: dialog.suggestion.folder })}
          initialName={t("backups.restoredName", {
            name: dialog.suggestion.treeName,
            date: today(),
          })}
          onClose={closeDialog}
          onSubmit={async (name) => {
            setTree(await treesApi.restore(dialog.backup, dialog.suggestion.folder, name));
            reload();
          }}
        />
      )}
      {dialog?.kind === "import" && (
        <ImportDialog
          path={dialog.path}
          onClose={closeDialog}
          onImported={({ tree, report }) => {
            setTree(tree);
            reload();
            setDialog({ kind: "importReport", name: tree.name, report });
          }}
        />
      )}
      {dialog?.kind === "importReport" && (
        <ImportReportDialog
          title={t("import.doneTitle", { name: dialog.name })}
          report={dialog.report}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteTreeDialog
          name={dialog.tree.name}
          onClose={closeDialog}
          onDelete={async () => {
            await treesApi.trash(dialog.tree.path);
            reload();
          }}
        />
      )}
    </Stack>
  );
}
