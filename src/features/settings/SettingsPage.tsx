import {
  Paper,
  SegmentedControl,
  Stack,
  Text,
  Title,
  type MantineColorScheme,
  useMantineColorScheme,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import { LANGUAGES, currentLanguage, isLanguage, setLanguage } from "../../i18n";
import { DATE_STYLES, formatDate, type DateStyle } from "../../lib/dates";
import { dateStyleSetting, useDateStyle } from "../dates/dateFormat";
import { PersonBoxSettings } from "../family/PersonBoxSettings";
import { BackupSettingsSection } from "./BackupSettingsSection";
import { ChartSettingsSection, ShortcutsSection, TreeFolderSection } from "./AppSettingsSections";
import { KinshipWordsSettings } from "../relationship/KinshipWordsSettings";
import { NAME_FORMATS, nameFormatSetting, useNameFormat, type NameFormat } from "../people/names";

/** The date shown as an example of each date format. */
const EXAMPLE_DATE = { kind: "plain", start: { year: 1890, month: 3, day: 5 } } as const;

const COLOR_SCHEMES: readonly MantineColorScheme[] = ["auto", "light", "dark"];

function isColorScheme(value: string): value is MantineColorScheme {
  return (COLOR_SCHEMES as readonly string[]).includes(value);
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const nameFormat = useNameFormat();
  const dateStyle = useDateStyle();
  const language = currentLanguage();

  const themeLabels: Record<MantineColorScheme, string> = {
    auto: t("settings.themeAuto"),
    light: t("settings.themeLight"),
    dark: t("settings.themeDark"),
  };

  return (
    <Stack gap="lg" maw={640}>
      <Title order={2}>{t("settings.title")}</Title>

      <Paper withBorder p="lg">
        <Stack gap="lg">
          <Stack gap={6}>
            <Text fw={500} id="settings-language">
              {t("settings.language")}
            </Text>
            <SegmentedControl
              aria-labelledby="settings-language"
              value={currentLanguage()}
              onChange={(value) => {
                if (isLanguage(value)) void setLanguage(value);
              }}
              data={LANGUAGES.map((language) => ({
                value: language,
                label: t(`languages.${language}`),
              }))}
            />
          </Stack>

          <Stack gap={6}>
            <Text fw={500} id="settings-theme">
              {t("settings.theme")}
            </Text>
            <SegmentedControl
              aria-labelledby="settings-theme"
              value={colorScheme}
              onChange={(value) => {
                if (isColorScheme(value)) setColorScheme(value);
              }}
              data={COLOR_SCHEMES.map((scheme) => ({ value: scheme, label: themeLabels[scheme] }))}
            />
          </Stack>

          <Stack gap={6}>
            <Text fw={500} id="settings-name-format">
              {t("settings.nameFormat")}
            </Text>
            <SegmentedControl
              aria-labelledby="settings-name-format"
              value={nameFormat}
              onChange={(value) => nameFormatSetting.set(value as NameFormat)}
              data={NAME_FORMATS.map((format) => ({
                value: format,
                label: t(`settings.nameFormats.${format}`),
              }))}
            />
          </Stack>

          <Stack gap={6}>
            <Text fw={500} id="settings-date-format">
              {t("settings.dateFormat")}
            </Text>
            <SegmentedControl
              aria-labelledby="settings-date-format"
              value={dateStyle}
              onChange={(value) => dateStyleSetting.set(value as DateStyle)}
              data={DATE_STYLES.map((style) => ({
                value: style,
                label: formatDate(EXAMPLE_DATE, { language, style }),
              }))}
            />
          </Stack>
        </Stack>
      </Paper>

      <PersonBoxSettings />
      <ChartSettingsSection />
      <KinshipWordsSettings />
      <TreeFolderSection />
      <BackupSettingsSection />
      <ShortcutsSection />
    </Stack>
  );
}
