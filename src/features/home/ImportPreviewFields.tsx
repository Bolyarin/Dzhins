import {
  Alert,
  Button,
  Center,
  Checkbox,
  Group,
  List,
  Loader,
  Select,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core";
import { IconAlertCircle, IconAlertTriangle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { TEXT_ENCODINGS, type ImportPreview, type TextEncoding } from "../../api/gedcom";
import type { ImportPreviewState } from "./useImportPreview";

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

/** Instead of the preview while the file is read, or when it cannot be. */
export function ImportPreviewPending({
  loadError,
  onClose,
}: {
  loadError: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  if (loadError) {
    return (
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
    );
  }
  return (
    <Center h={160}>
      <Stack align="center" gap="xs">
        <Loader />
        <Text size="sm" c="dimmed">
          {t("import.reading")}
        </Text>
      </Stack>
    </Center>
  );
}

interface ImportPreviewFieldsProps {
  state: ImportPreviewState;
  preview: ImportPreview;
  disabled: boolean;
}

/** What is in a GEDCOM file and the options for reading it (spec 8.1.1). */
export function ImportPreviewFields({ state, preview, disabled }: ImportPreviewFieldsProps) {
  const { t } = useTranslation();
  const encodingOptions = TEXT_ENCODINGS.map((value) => ({
    value,
    label:
      value === preview.detectedEncoding
        ? t("import.detected", { name: t(`import.encodings.${value}`) })
        : t(`import.encodings.${value}`),
  }));

  return (
    <>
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
          if (value) state.setEncoding(value as TextEncoding);
        }}
        allowDeselect={false}
        disabled={disabled}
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
            checked={state.splitPatronymic}
            onChange={(event) => state.setSplitPatronymic(event.currentTarget.checked)}
            disabled={disabled}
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
    </>
  );
}
