import { Alert, Button, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { IconAlertCircle, IconFolder } from "@tabler/icons-react";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { pickFolder } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import { defaultTreeFolder } from "../trees/treeFolder";

/** Runs a dialog's async submit and keeps its busy/error state. */
function useSubmit(onDone: () => void) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone();
    } catch (failure) {
      setError(errorMessage(t, failure));
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

function ErrorAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert color="red" icon={<IconAlertCircle size={18} />} role="alert">
      {message}
    </Alert>
  );
}

interface NewTreeDialogProps {
  /** The texts of the dialog, when it is not for an empty tree. */
  title?: string;
  description?: string;
  submitLabel?: string;
  onClose: () => void;
  onCreate: (folder: string, name: string) => Promise<void>;
}

export function NewTreeDialog({
  title,
  description,
  submitLabel,
  onClose,
  onCreate,
}: NewTreeDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const { busy, error, submit } = useSubmit(onClose);

  useEffect(() => {
    defaultTreeFolder()
      .then((path) => setFolder((current) => current || path))
      .catch((failure: unknown) => console.warn("No default folder", failure));
  }, []);

  const chooseFolder = async () => {
    const path = await pickFolder(folder || undefined);
    if (path) setFolder(path);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(() => onCreate(folder, name));
  };

  return (
    <Modal
      opened
      onClose={busy ? () => {} : onClose}
      title={title ?? t("treeDialog.newTitle")}
      size="lg"
    >
      <form onSubmit={onSubmit}>
        <Stack>
          {description && <Text size="sm">{description}</Text>}
          <TextInput
            label={t("treeDialog.name")}
            description={t("treeDialog.nameHint")}
            placeholder={t("treeDialog.namePlaceholder")}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            data-autofocus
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
            <Button variant="default" onClick={() => void chooseFolder()}>
              {t("treeDialog.chooseFolder")}
            </Button>
          </Group>
          <ErrorAlert message={error} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={busy}>
              {t("treeDialog.cancel")}
            </Button>
            <Button type="submit" loading={busy} disabled={!name.trim() || !folder}>
              {submitLabel ?? t("treeDialog.create")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

interface TreeNameDialogProps {
  title: string;
  submitLabel: string;
  /** Said above the name, e.g. where the tree goes. */
  description?: string;
  initialName: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<void>;
}

/** Asks for a tree name (rename, duplicate). */
export function TreeNameDialog({
  title,
  submitLabel,
  description,
  initialName,
  onClose,
  onSubmit,
}: TreeNameDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(initialName);
  const { busy, error, submit } = useSubmit(onClose);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(() => onSubmit(name));
  };

  return (
    <Modal opened onClose={onClose} title={title}>
      <form onSubmit={handleSubmit}>
        <Stack>
          {description && <Text size="sm">{description}</Text>}
          <TextInput
            label={t("treeDialog.name")}
            description={t("treeDialog.nameHint")}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            onFocus={(event) => event.currentTarget.select()}
            data-autofocus
            required
          />
          <ErrorAlert message={error} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t("treeDialog.cancel")}
            </Button>
            <Button type="submit" loading={busy} disabled={!name.trim()}>
              {submitLabel}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

interface DeleteTreeDialogProps {
  name: string;
  onClose: () => void;
  onDelete: () => Promise<void>;
}

export function DeleteTreeDialog({ name, onClose, onDelete }: DeleteTreeDialogProps) {
  const { t } = useTranslation();
  const { busy, error, submit } = useSubmit(onClose);

  return (
    <Modal opened onClose={onClose} title={t("treeDialog.deleteTitle")}>
      <Stack>
        <Text>{t("treeDialog.deleteText", { name })}</Text>
        <ErrorAlert message={error} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} data-autofocus>
            {t("treeDialog.cancel")}
          </Button>
          <Button color="red" loading={busy} onClick={() => void submit(onDelete)}>
            {t("treeDialog.deleteSubmit")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
