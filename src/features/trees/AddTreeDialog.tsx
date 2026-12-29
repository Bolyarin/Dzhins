import { Alert, Button, Group, Modal, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAlertCircle } from "@tabler/icons-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { errorMessage } from "../../api/errors";
import type { ImportOptions, ImportReport } from "../../api/gedcom";
import { treesApi, type AddTreeResult, type OpenTree } from "../../api/trees";
import type { AddedRecords } from "../duplicates/addedRecords";
import { ImportPreviewFields, ImportPreviewPending } from "../home/ImportPreviewFields";
import { ImportReportDialog } from "../home/ImportReportDialog";
import { useImportPreview } from "../home/useImportPreview";
import { useOpenTree } from "./treeContext";

interface AddTreeDialogProps {
  /** The open tree. */
  tree: OpenTree;
  /** The `.dzhins`, `.ged`, `.gdz` or `.zip` to add. */
  path: string;
  onClose: () => void;
}

interface FormProps extends AddTreeDialogProps {
  busy: boolean;
  error: string | null;
  /** `options` are for GEDCOM. */
  onAdd: (options: ImportOptions | null) => void;
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function samePath(a: string, b: string): boolean {
  const plain = (path: string) => path.replaceAll("/", "\\").toLowerCase();
  return plain(a) === plain(b);
}

function needsAttention(report: ImportReport): boolean {
  return report.missingFiles.length > 0 || report.warnings.length > 0 || report.moreWarnings > 0;
}

/** Adds another tree into the open one, then shows the likely duplicates (spec 8.3). */
export function AddTreeDialog(props: AddTreeDialogProps) {
  const { tree, path, onClose } = props;
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // With the tree of the add: another one may be opened while the report is shown.
  const [done, setDone] = useState<{
    into: OpenTree;
    result: AddTreeResult;
    report: ImportReport;
  } | null>(null);

  const showDuplicates = (into: OpenTree, { people, last }: AddTreeResult) => {
    const added: AddedRecords = { tree: into.path, last };
    onClose();
    void navigate("/duplicates", { state: { added } });
    notifications.show({ message: t("addTree.done", { count: people, tree: into.name }) });
  };

  const add = async (options: ImportOptions | null) => {
    setBusy(true);
    setError(null);
    try {
      const result = await treesApi.addTree(tree.path, path, options);
      changed(result.history);
      const { report } = result;
      if (report && needsAttention(report)) setDone({ into: tree, result, report });
      else showDuplicates(tree, result);
    } catch (failure) {
      setError(errorMessage(t, failure));
      setBusy(false);
    }
  };

  if (done) {
    return (
      <ImportReportDialog
        title={t("addTree.reportTitle", { file: fileName(path) })}
        report={done.report}
        onClose={() => showDuplicates(done.into, done.result)}
      />
    );
  }

  const form: FormProps = { ...props, busy, error, onAdd: (options) => void add(options) };
  return (
    <Modal
      opened
      onClose={busy ? () => {} : onClose}
      title={t("addTree.title")}
      size="lg"
      closeOnClickOutside={!busy}
    >
      {samePath(path, tree.path) ? (
        <Stack>
          <Alert color="red" icon={<IconAlertCircle size={18} />} role="alert">
            {t("addTree.itself", { tree: tree.name })}
          </Alert>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t("import.close")}
            </Button>
          </Group>
        </Stack>
      ) : /\.(ged|gdz|zip)$/i.test(path) ? (
        <GedcomForm {...form} />
      ) : (
        <AddForm {...form} options={null} />
      )}
    </Modal>
  );
}

function GedcomForm(props: FormProps) {
  const state = useImportPreview(props.path);
  const { preview, loadError } = state;
  if (loadError || !preview) {
    return <ImportPreviewPending loadError={loadError} onClose={props.onClose} />;
  }
  return (
    <AddForm {...props} options={state.options(preview)}>
      <ImportPreviewFields state={state} preview={preview} disabled={props.busy} />
    </AddForm>
  );
}

function AddForm({
  tree,
  path,
  busy,
  error,
  options,
  onAdd,
  onClose,
  children,
}: FormProps & { options: ImportOptions | null; children?: ReactNode }) {
  const { t } = useTranslation();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    onAdd(options);
  };

  return (
    <form onSubmit={onSubmit}>
      <Stack>
        <Text size="sm">{t("addTree.text", { file: fileName(path), tree: tree.name })}</Text>
        {children}
        <Text size="sm" c="dimmed">
          {t("addTree.hint")}
        </Text>
        {error && (
          <Alert color="red" icon={<IconAlertCircle size={18} />} role="alert">
            {error}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={busy}>
            {t("treeDialog.cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {t("addTree.submit")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
