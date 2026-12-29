import { Alert, Button, Group, Modal, Paper, Stack, Text } from "@mantine/core";
import { IconCircleCheck, IconFileExport, IconTrees, IconX } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { errorMessage } from "../../api/errors";
import { SELECTION_STEPS, type SelectionStep } from "../../api/people";
import { treesApi } from "../../api/trees";
import { NewTreeDialog } from "../home/TreeDialogs";
import { ExportDialog } from "../trees/ExportDialog";
import { useOpenTree } from "../trees/treeContext";
import classes from "./Selection.module.css";
import { useSelection } from "./selectionContext";

type Dialog =
  | { kind: "save" | "export"; people: number[] }
  | { kind: "saved"; name: string; path: string }
  | null;

/** What to do with the chosen people (spec 4.4); nothing when nobody is chosen. */
export function SelectionBar() {
  const { t } = useTranslation();
  const { tree } = useOpenTree();
  const { selected, extend, clear } = useSelection();
  const [extending, setExtending] = useState<SelectionStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const count = selected.size;

  const extendBy = async (step: SelectionStep) => {
    setExtending(step);
    setError(null);
    try {
      await extend(step);
    } catch (failure) {
      setError(errorMessage(t, failure));
    } finally {
      setExtending(null);
    }
  };

  if (!tree) return null;
  return (
    <>
      {count > 0 && (
        <Paper
          withBorder
          shadow="sm"
          p="xs"
          className={classes.bar}
          role="group"
          aria-label={t("selection.title")}
        >
          <Group gap="xs">
            <Text size="sm" fw={600} aria-live="polite">
              {t("selection.count", { count })}
            </Text>
            {SELECTION_STEPS.map((step) => (
              <Button
                key={step}
                size="xs"
                variant="light"
                loading={extending === step}
                disabled={extending !== null}
                onClick={() => void extendBy(step)}
              >
                {t(`selection.add.${step}`, { count })}
              </Button>
            ))}
            <Button
              size="xs"
              leftSection={<IconTrees size={14} />}
              disabled={extending !== null}
              onClick={() => setDialog({ kind: "save", people: [...selected] })}
            >
              {t("selection.save")}
            </Button>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconFileExport size={14} />}
              disabled={extending !== null}
              onClick={() => setDialog({ kind: "export", people: [...selected] })}
            >
              {t("selection.export")}
            </Button>
            <Button
              size="xs"
              variant="subtle"
              color="gray"
              leftSection={<IconX size={14} />}
              disabled={extending !== null}
              onClick={() => {
                setError(null);
                clear();
              }}
            >
              {t("selection.clear")}
            </Button>
          </Group>
          {error && (
            <Alert color="red" mt="xs" role="alert">
              {error}
            </Alert>
          )}
        </Paper>
      )}
      {dialog?.kind === "save" && (
        <NewTreeDialog
          title={t("selection.saveTitle")}
          description={t("selection.saveHint", { count: dialog.people.length })}
          submitLabel={t("selection.saveSubmit")}
          // Not the message that the tree is saved, which comes just before this.
          onClose={() => setDialog((current) => (current?.kind === "save" ? null : current))}
          onCreate={async (folder, name) => {
            const path = await treesApi.savePeople(dialog.people, folder, name);
            setDialog({ kind: "saved", name: name.trim(), path });
          }}
        />
      )}
      {dialog?.kind === "saved" && (
        <SavedDialog name={dialog.name} path={dialog.path} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "export" && (
        <ExportDialog tree={tree} people={dialog.people} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

/** Says that the new tree is saved and offers to open it. */
function SavedDialog({ name, path, onClose }: { name: string; path: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { setTree } = useOpenTree();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      setTree(await treesApi.open(path));
      onClose();
      void navigate("/family");
    } catch (failure) {
      setError(errorMessage(t, failure));
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title={t("selection.saveTitle")}>
      <Stack>
        <Alert color="green" icon={<IconCircleCheck size={18} />}>
          {t("selection.saved", { name })}
        </Alert>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t("selection.close")}
          </Button>
          <Button loading={busy} onClick={() => void open()}>
            {t("selection.open")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
