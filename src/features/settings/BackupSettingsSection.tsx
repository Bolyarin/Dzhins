import {
  Alert,
  Button,
  CloseButton,
  Group,
  NumberInput,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { IconFolder } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { pickFolder } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import { MAX_BACKUPS_KEPT, treesApi, type BackupSettings } from "../../api/trees";

/**
 * "Backups" in the settings (spec 4.3, 9): how many copies to keep and a second
 * folder. Kept by the Rust side, which makes the copies (also when the app exits).
 */
export function BackupSettingsSection() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<BackupSettings | null>(null);
  const [keep, setKeep] = useState<number | string>("");
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    treesApi
      .backupSettings()
      .then((loaded) => {
        if (cancelled) return;
        setSettings(loaded);
        setKeep(loaded.keep);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(failure);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (next: BackupSettings) => {
    setError(null);
    try {
      const saved = await treesApi.setBackupSettings(next);
      setSettings(saved);
      setKeep(saved.keep);
    } catch (failure) {
      setError(failure);
      if (settings) setKeep(settings.keep);
    }
  };

  const chooseFolder = async () => {
    if (!settings) return;
    const folder = await pickFolder(settings.secondFolder ?? undefined);
    if (folder) await save({ ...settings, secondFolder: folder });
  };

  return (
    <Paper withBorder p="lg">
      <Stack gap="md">
        <Title order={4}>{t("settings.backups")}</Title>
        <Text size="sm" c="dimmed">
          {t("settings.backupsHint")}
        </Text>
        <NumberInput
          w={200}
          label={t("settings.backupsKeep")}
          min={1}
          max={MAX_BACKUPS_KEPT}
          clampBehavior="strict"
          allowDecimal={false}
          value={keep}
          disabled={!settings}
          onChange={setKeep}
          onBlur={() => {
            if (settings && typeof keep === "number" && keep !== settings.keep) {
              void save({ ...settings, keep });
            }
          }}
        />
        <Group gap="xs" align="flex-end" wrap="nowrap">
          <TextInput
            style={{ flex: 1 }}
            label={t("settings.backupsSecondFolder")}
            placeholder={t("settings.backupsNoSecondFolder")}
            value={settings?.secondFolder ?? ""}
            readOnly
            leftSection={<IconFolder size={16} />}
            rightSection={
              settings?.secondFolder ? (
                <CloseButton
                  size="sm"
                  aria-label={t("settings.backupsClearFolder")}
                  onClick={() => void save({ ...settings, secondFolder: null })}
                />
              ) : null
            }
          />
          <Button variant="default" disabled={!settings} onClick={() => void chooseFolder()}>
            {t("treeDialog.chooseFolder")}
          </Button>
        </Group>
        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}
      </Stack>
    </Paper>
  );
}
