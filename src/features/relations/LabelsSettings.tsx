import {
  ActionIcon,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MAX_LABEL_CHARS, relationsApi, type Label, type LabelData } from "../../api/relations";
import { useOpenTree } from "../trees/treeContext";
import { LabelColorButton, NewLabelForm } from "./Labels";
import { labelError } from "./labelTexts";
import { useLabels } from "./useLabels";

/** The labels of the tree: renaming, colours and deleting (spec 5.12). */
export function LabelsSettings() {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const labels = useLabels();
  const [deleting, setDeleting] = useState<Label | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async (label: Label) => {
    setBusy(true);
    try {
      changed(await relationsApi.deleteLabel(label.id));
      setDeleting(null);
    } catch (err) {
      setError(labelError(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Paper withBorder p="lg">
      <Stack gap="sm">
        <Text fw={500} id="tree-labels">
          {t("labels.title")}
        </Text>
        {labels === null ? (
          <Loader size="sm" />
        ) : labels.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("labels.none")}
          </Text>
        ) : (
          <Stack gap="xs" role="list" aria-labelledby="tree-labels">
            {labels.map((label) => (
              <LabelRow
                // Saved again: starts from what is saved.
                key={`${label.id}:${label.name}:${label.color}`}
                label={label}
                onDelete={() => {
                  setError(null);
                  setDeleting(label);
                }}
              />
            ))}
          </Stack>
        )}
        <Text size="sm" c="dimmed">
          {t("labels.hint")}
        </Text>
        <NewLabelForm />
      </Stack>

      <Modal
        opened={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t("labels.deleteTitle")}
      >
        {deleting && (
          <Stack>
            <Text>{t("labels.deleteConfirm", { name: deleting.name, count: deleting.count })}</Text>
            {error && (
              <Text c="red" size="sm" role="alert">
                {error}
              </Text>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDeleting(null)}>
                {t("labels.cancel")}
              </Button>
              <Button color="red" loading={busy} onClick={() => void remove(deleting)}>
                {t("labels.deleteButton")}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Paper>
  );
}

function LabelRow({ label, onDelete }: { label: Label; onDelete: () => void }) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const [name, setName] = useState(label.name);
  const [error, setError] = useState<string | null>(null);

  const save = async (data: LabelData) => {
    if (!data.name.trim() || (data.name.trim() === label.name && data.color === label.color)) {
      setName(label.name);
      return;
    }
    try {
      changed(await relationsApi.updateLabel(label.id, data));
    } catch (err) {
      setError(labelError(t, err));
    }
  };

  return (
    <Group gap="xs" wrap="nowrap" align="flex-start" role="listitem">
      <LabelColorButton
        label={label}
        onChange={(color) => void save({ name: label.name, color })}
      />
      <TextInput
        aria-label={t("labels.nameOf", { name: label.name })}
        value={name}
        maxLength={MAX_LABEL_CHARS}
        error={error}
        style={{ flex: 1 }}
        onChange={(event) => {
          setName(event.currentTarget.value);
          setError(null);
        }}
        onBlur={() => void save({ name, color: label.color })}
        onKeyDown={(event) => {
          if (event.key === "Enter") void save({ name, color: label.color });
          if (event.key === "Escape") {
            setName(label.name);
            setError(null);
          }
        }}
      />
      <Text size="sm" c="dimmed" mt={8} miw={70}>
        {t("labels.count", { count: label.count })}
      </Text>
      <ActionIcon
        variant="subtle"
        color="red"
        size="lg"
        aria-label={t("labels.delete", { name: label.name })}
        onClick={onDelete}
      >
        <IconTrash size={16} />
      </ActionIcon>
    </Group>
  );
}
