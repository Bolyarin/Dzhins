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

const COLOR_SCHEMES: readonly MantineColorScheme[] = ["auto", "light", "dark"];

function isColorScheme(value: string): value is MantineColorScheme {
  return (COLOR_SCHEMES as readonly string[]).includes(value);
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { colorScheme, setColorScheme } = useMantineColorScheme();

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
        </Stack>
      </Paper>
    </Stack>
  );
}
