import {
  Alert,
  Button,
  Center,
  Checkbox,
  Group,
  List,
  Loader,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconAlertCircle, IconAlertTriangle, IconFolder } from "@tabler/icons-react";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { pickFolder } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import {
  gedcomApi,
  TEXT_ENCODINGS,
  type ImportPreview,
  type ImportResult,
  type TextEncoding,
} from "../../api/gedcom";
import { defaultTreeFolder } from "../trees/treeFolder";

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

function Count({ label, value }: { label: string; value: number }) {
  // By the language of the app, not of the system.
  const { i18n } = useTranslation();
  return (
    <Stack gap={0}>
      <Text fw={600} size="lg">
        {value.toLocaleString(i18n.language)}
      </Text>
      <Text size="sm" c="dimmed">
        {label}
      </Text>
    </Stack>
  );
}

/** The preview before a GEDCOM import and its options (spec 8.1.1). */
export function ImportDialog({ path, onClose, onImported }: ImportDialogProps) {
  const { t, i18n } = useTranslation();
  const [encoding, setEncoding] = useState<TextEncoding | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [splitPatronymic, setSplitPatronymic] = useState<boolean | null>(null);
  const [name, setName] = useState(() => fileStem(path));
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    gedcomApi
      .preview(path, encoding)
      .then((result) => {
        if (cancelled) return;
        setPreview(result);
        setLoadError(null);
        // The suggestion counts until the user decides.
        setSplitPatronymic((current) => current ?? result.patronymicSuggested);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setLoadError(errorMessage(t, failure));
      });
    return () => {
      cancelled = true;
    };
  }, [path, encoding, t]);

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
      const result = await gedcomApi.import(path, folder, name, {
        encoding: preview.encoding,
        splitPatronymic: splitPatronymic ?? false,
        language: i18n.language.startsWith("en") ? "en" : "bg",
      });
      onImported(result);
    } catch (failure) {
      setError(errorMessage(t, failure));
      setBusy(false);
    }
  };

  const encodingOptions = TEXT_ENCODINGS.map((value) => ({
    value,
    label:
      value === preview?.detectedEncoding
        ? t("import.detected", { name: t(`import.encodings.${value}`) })
        : t(`import.encodings.${value}`),
  }));

  return (
    <Modal
      opened
      onClose={busy ? () => {} : onClose}
      title={t("import.title")}
      size="lg"
      closeOnClickOutside={!busy}
    >
      {loadError ? (
        <Stack>
          <Alert color="red" icon={<IconAlertCircle size={18} />} role="alert">
            {loadError}
          </Alert>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t("import.close")}
            </Button>
          </Group>
        </Stack>
      ) : !preview ? (
        <Center h={160}>
          <Stack align="center" gap="xs">
            <Loader />
            <Text size="sm" c="dimmed">
              {t("import.reading")}
            </Text>
          </Stack>
        </Center>
      ) : (
        <form onSubmit={(event) => void onSubmit(event)}>
          <Stack>
            <Text size="sm">
              {[
                preview.version && t("import.version", { version: preview.version }),
                preview.program && t("import.program", { program: preview.program }),
              ]
                .filter(Boolean)
                .join(" · ") || t("import.unknownSource")}
            </Text>
            <Select
              label={t("import.encoding")}
              data={encodingOptions}
              value={preview.encoding}
              onChange={(value) => {
                if (value) setEncoding(value as TextEncoding);
              }}
              allowDeselect={false}
              disabled={busy}
            />
            {preview.decodeErrors && (
              <Alert color="yellow" icon={<IconAlertTriangle size={18} />}>
                {t("import.decodeErrors")}
              </Alert>
            )}
            <SimpleGrid cols={5} spacing="xs" aria-label={t("import.contents")}>
              <Count label={t("import.people")} value={preview.people} />
              <Count label={t("import.families")} value={preview.families} />
              <Count label={t("import.sources")} value={preview.sources} />
              <Count label={t("import.repositories")} value={preview.repositories} />
              <Count label={t("import.media")} value={preview.media} />
            </SimpleGrid>
            {preview.patronymicCandidates > 0 && (
              <Stack gap={4}>
                <Checkbox
                  label={t("import.patronymic")}
                  description={t("import.patronymicHint", {
                    count: preview.patronymicCandidates,
                  })}
                  checked={splitPatronymic ?? false}
                  onChange={(event) => setSplitPatronymic(event.currentTarget.checked)}
                  disabled={busy}
                />
                <List size="sm" ml={36} c="dimmed">
                  {preview.patronymicExamples.map((example, index) => (
                    <List.Item key={index}>
                      {t("import.patronymicExample", {
                        name: [example.given, example.patronymic, example.surname]
                          .filter(Boolean)
                          .join(" "),
                        given: example.given,
                        patronymic: example.patronymic,
                      })}
                    </List.Item>
                  ))}
                </List>
              </Stack>
            )}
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
