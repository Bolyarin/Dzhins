import {
  Button,
  Group,
  List,
  Modal,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { ImportReport, ImportWarning } from "../../api/gedcom";

interface ImportReportDialogProps {
  name: string;
  report: ImportReport;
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

/** The report after a GEDCOM import (spec 8.1.1). */
export function ImportReportDialog({ name, report, onClose }: ImportReportDialogProps) {
  const { t } = useTranslation();
  const warningText = (warning: ImportWarning) => {
    const text = t(`import.warnings.${warning.kind}`, { text: warning.text });
    return warning.line ? t("import.atLine", { line: warning.line, text }) : text;
  };
  const warnings = report.warnings.length + report.moreWarnings;

  return (
    <Modal opened onClose={onClose} title={t("import.doneTitle", { name })} size="lg">
      <Stack>
        <SimpleGrid cols={3} spacing="xs" aria-label={t("import.contents")}>
          <Count label={t("import.people")} value={report.people} />
          <Count label={t("import.families")} value={report.families} />
          <Count label={t("import.places")} value={report.places} />
          <Count label={t("import.sources")} value={report.sources} />
          <Count label={t("import.repositories")} value={report.repositories} />
          <Count label={t("import.media")} value={report.media} />
        </SimpleGrid>

        {report.missingFiles.length > 0 && (
          <Stack gap="xs">
            <Title order={5}>
              {t("import.missingFiles", { count: report.missingFiles.length })}
            </Title>
            <ScrollArea.Autosize mah={160}>
              <List size="sm" aria-label={t("import.missingFiles", { count: 0 })}>
                {report.missingFiles.map((file, index) => (
                  <List.Item key={index}>
                    <Text size="sm" style={{ wordBreak: "break-all" }}>
                      {file.file}
                      {file.online && (
                        <Text span size="sm" c="dimmed">
                          {" "}
                          {t("import.online")}
                        </Text>
                      )}
                    </Text>
                  </List.Item>
                ))}
              </List>
            </ScrollArea.Autosize>
          </Stack>
        )}

        {warnings > 0 && (
          <Stack gap="xs">
            <Title order={5}>{t("import.warningsTitle", { count: warnings })}</Title>
            <ScrollArea.Autosize mah={200}>
              <List size="sm">
                {report.warnings.map((warning, index) => (
                  <List.Item key={index}>{warningText(warning)}</List.Item>
                ))}
                {report.moreWarnings > 0 && (
                  <List.Item>{t("import.moreWarnings", { count: report.moreWarnings })}</List.Item>
                )}
              </List>
            </ScrollArea.Autosize>
          </Stack>
        )}

        {report.missingFiles.length === 0 && warnings === 0 && (
          <Text size="sm">{t("import.clean")}</Text>
        )}

        <Group justify="flex-end">
          <Button onClick={onClose}>{t("import.close")}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
