import { Alert, Button, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { IconAlertCircle, IconFolder } from "@tabler/icons-react";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { pickFolder } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import { gedcomApi, type ImportResult } from "../../api/gedcom";
import { defaultTreeFolder } from "../trees/treeFolder";
import { ImportPreviewFields, ImportPreviewPending } from "./ImportPreviewFields";
import { useImportPreview } from "./useImportPreview";

interface ImportDialogProps {
  /** The `.ged`, `.gdz` or `.zip` to import. */
  path: string;
  onClose: () => void;
  onImported: (result: ImportResult) => void;
}

/** "C:\…\Желеви.ged" → "Желеви". */
function fileStem(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  return file.replace(/\.(ged|gdz|zip)$/i, "");
}

/** The preview before a GEDCOM import and its options (spec 8.1.1). */
export function ImportDialog({ path, onClose, onImported }: ImportDialogProps) {
  const { t } = useTranslation();
  const state = useImportPreview(path);
  const { preview, loadError } = state;
  const [name, setName] = useState(() => fileStem(path));
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    defaultTreeFolder()
      .then((value) => setFolder((current) => current || value))
      .catch((failure: unknown) => console.warn("No default folder", failure));
  }, []);

  const chooseFolder = async () => {
    const chosen = await pickFolder(folder || undefined);
    if (chosen) setFolder(chosen);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const result = await gedcomApi.import(path, folder, name, state.options(preview));
      onImported(result);
    } catch (failure) {
      setError(errorMessage(t, failure));
      setBusy(false);
    }
  };

  return (
    <Modal
      opened
      onClose={busy ? () => {} : onClose}
      title={t("import.title")}
      size="lg"
      closeOnClickOutside={!busy}
    >
      {loadError || !preview ? (
        <ImportPreviewPending loadError={loadError} onClose={onClose} />
      ) : (
        <form onSubmit={(event) => void onSubmit(event)}>
          <Stack>
            <ImportPreviewFields state={state} preview={preview} disabled={busy} />
            <TextInput
              label={t("import.name")}
              description={t("treeDialog.nameHint")}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              disabled={busy}
              required
            />
            <Group gap="xs" align="flex-end" wrap="nowrap">
              <TextInput
                label={t("treeDialog.folder")}
                value={folder}
                readOnly
                leftSection={<IconFolder size={16} />}
                style={{ flex: 1 }}
              />
              <Button variant="default" onClick={() => void chooseFolder()} disabled={busy}>
                {t("treeDialog.chooseFolder")}
              </Button>
            </Group>
            <Text size="sm" c="dimmed">
              {t("import.newTreeHint")}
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
              <Button type="submit" loading={busy} disabled={!name.trim() || !folder}>
                {t("import.submit")}
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}
