import {
  Alert,
  Button,
  Checkbox,
  Group,
  Modal,
  Radio,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core";
import { IconAlertCircle, IconCircleCheck } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { pickSaveFile } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import {
  EXPORT_EXTENSIONS,
  EXPORT_FORMATS,
  LIVING_EXPORTS,
  gedcomApi,
  type ExportFormat,
  type ExportReport,
  type LivingExport,
} from "../../api/gedcom";
import { treesApi, type OpenTree } from "../../api/trees";

interface ExportDialogProps {
  tree: OpenTree;
  onClose: () => void;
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

/** The folder separator the path already uses ("\" on Windows). */
function joinPath(folder: string, file: string): string {
  if (!folder) return file;
  const separator = folder.includes("/") && !folder.includes("\\") ? "/" : "\\";
  return folder.endsWith(separator) ? `${folder}${file}` : `${folder}${separator}${file}`;
}

/** The GEDCOM export of the open tree (spec 8.2.1). */
export function ExportDialog({ tree, onClose }: ExportDialogProps) {
  const { t, i18n } = useTranslation();
  const [format, setFormat] = useState<ExportFormat>("gedcom551");
  const [living, setLiving] = useState<LivingExport>("all");
  const [notes, setNotes] = useState(true);
  const [sources, setSources] = useState(true);
  const [media, setMedia] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ path: string; report: ExportReport } | null>(null);

  const exportTree = async () => {
    setError(null);
    const extension = EXPORT_EXTENSIONS[format];
    const path = await pickSaveFile(
      joinPath(tree.folder, `${tree.name}.${extension}`),
      t(`export.formats.${format}.label`),
      extension,
    );
    if (!path) return;
    setBusy(true);
    try {
      const report = await gedcomApi.export(path, {
        format,
        living,
        notes,
        sources,
        media,
        language: i18n.language.startsWith("en") ? "en" : "bg",
      });
      setDone({ path, report });
    } catch (failure) {
      setError(errorMessage(t, failure));
    } finally {
      setBusy(false);
    }
  };

  const reveal = async (path: string) => {
    try {
      await treesApi.reveal(path);
    } catch (failure) {
      setError(errorMessage(t, failure));
    }
  };

  return (
    <Modal
      opened
      onClose={busy ? () => {} : onClose}
      title={t("export.title")}
      size="lg"
      closeOnClickOutside={!busy}
    >
      {done ? (
        <Stack>
          <Alert color="green" icon={<IconCircleCheck size={18} />}>
            <Text size="sm" style={{ wordBreak: "break-all" }}>
              {t("export.done", { path: done.path })}
            </Text>
          </Alert>
          <SimpleGrid cols={3} spacing="xs" aria-label={t("export.contents")}>
            <Count label={t("export.people")} value={done.report.people} />
            <Count label={t("export.families")} value={done.report.families} />
            <Count label={t("export.sources")} value={done.report.sources} />
            <Count label={t("export.repositories")} value={done.report.repositories} />
            <Count label={t("export.media")} value={done.report.media} />
            {(format === "gedcom551Zip" || format === "gedzip") && (
              <Count label={t("export.files")} value={done.report.files} />
            )}
          </SimpleGrid>
          {done.report.livingLimited > 0 && (
            <Text size="sm">
              {t(
                living === "hidden"
                  ? "export.livingLimited.hidden"
                  : "export.livingLimited.namesOnly",
                { count: done.report.livingLimited },
              )}
            </Text>
          )}
          {error && (
            <Alert color="red" icon={<IconAlertCircle size={18} />} role="alert">
              {error}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => void reveal(done.path)}>
              {t("export.reveal")}
            </Button>
            <Button onClick={onClose}>{t("export.close")}</Button>
          </Group>
        </Stack>
      ) : (
        <Stack>
          <Radio.Group
            label={t("export.format")}
            value={format}
            onChange={(value) => setFormat(value as ExportFormat)}
          >
            <Stack gap="xs" mt="xs">
              {EXPORT_FORMATS.map((value) => (
                <Radio
                  key={value}
                  value={value}
                  label={t(`export.formats.${value}.label`)}
                  description={t(`export.formats.${value}.hint`)}
                  disabled={busy}
                />
              ))}
            </Stack>
          </Radio.Group>
          <Stack gap={4}>
            <Text size="sm" fw={500} id="export-living">
              {t("export.living")}
            </Text>
            <SegmentedControl
              aria-labelledby="export-living"
              value={living}
              onChange={(value) => setLiving(value as LivingExport)}
              data={LIVING_EXPORTS.map((value) => ({
                value,
                label: t(`export.livingOptions.${value}`),
              }))}
              disabled={busy}
            />
            <Text size="xs" c="dimmed">
              {t("export.livingHint")}
            </Text>
          </Stack>
          <Stack gap="xs">
            <Text size="sm" fw={500}>
              {t("export.include")}
            </Text>
            <Group>
              <Checkbox
                label={t("export.notes")}
                checked={notes}
                onChange={(event) => setNotes(event.currentTarget.checked)}
                disabled={busy}
              />
              <Checkbox
                label={t("export.sourcesOption")}
                checked={sources}
                onChange={(event) => setSources(event.currentTarget.checked)}
                disabled={busy}
              />
              <Checkbox
                label={t("export.mediaOption")}
                checked={media}
                onChange={(event) => setMedia(event.currentTarget.checked)}
                disabled={busy}
              />
            </Group>
          </Stack>
          <Text size="sm" c="dimmed">
            {t("export.losses")}
          </Text>
          {error && (
            <Alert color="red" icon={<IconAlertCircle size={18} />} role="alert">
              {error}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={busy}>
              {t("export.cancel")}
            </Button>
            <Button onClick={() => void exportTree()} loading={busy}>
              {t("export.submit")}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
