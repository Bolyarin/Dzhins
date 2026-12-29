import {
  Button,
  Checkbox,
  ColorInput,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { PersonBrief } from "../../api/families";
import { SEXES, emptyName } from "../../api/people";
import type { PersonClan } from "../clans/useClans";
import { DEFAULT_BOX_COLORS, boxSetting, useBoxSettings, type BoxSettings } from "./boxSettings";
import { PersonBox } from "./PersonBox";

/** Made-up people for the preview. */
const EXAMPLES: PersonBrief[] = [
  {
    id: -1,
    sex: "male",
    name: { ...emptyName(), given: "Иван", surname: "Петров" },
    birth: { kind: "plain", start: { year: 1890 } },
    death: { kind: "plain", start: { year: 1950 } },
    birthPlace: "Баня, Пловдив, България",
    birthTime: null,
    birthRegistered: null,
    deceased: true,
    photo: null,
  },
  {
    id: -2,
    sex: "female",
    name: { ...emptyName(), given: "Мария", surname: "Петрова" },
    birth: { kind: "plain", start: { year: 1985 } },
    death: null,
    birthPlace: "София, България",
    birthTime: null,
    birthRegistered: null,
    deceased: false,
    photo: null,
  },
];

/** Иван has a clan, Мария has none. */
const EXAMPLE_CLANS: Record<number, PersonClan[]> = {
  [-1]: [{ clan: { id: -1, name: "Петрови", color: "green", note: "" }, founder: null }],
};

const noop = () => {};

/** "Person box" in the settings (spec 9): what the boxes show and their colours. */
export function PersonBoxSettings() {
  const { t } = useTranslation();
  const settings = useBoxSettings();
  const update = (change: Partial<BoxSettings>) => boxSetting.set({ ...settings, ...change });

  return (
    <Paper withBorder p="lg">
      <Stack gap="md">
        <Title order={4}>{t("settings.personBox")}</Title>
        <Group gap="lg">
          <Checkbox
            label={t("settings.boxPhoto")}
            checked={settings.photo}
            onChange={(event) => update({ photo: event.currentTarget.checked })}
          />
          <Checkbox
            label={t("settings.boxYears")}
            checked={settings.years}
            onChange={(event) => update({ years: event.currentTarget.checked })}
          />
          <Checkbox
            label={t("settings.boxBirthPlace")}
            checked={settings.birthPlace}
            onChange={(event) => update({ birthPlace: event.currentTarget.checked })}
          />
          <Checkbox
            label={t("clans.one")}
            checked={settings.clan}
            onChange={(event) => update({ clan: event.currentTarget.checked })}
          />
        </Group>
        <Checkbox
          label={t("settings.boxColorByClan")}
          checked={settings.colorByClan}
          onChange={(event) => update({ colorByClan: event.currentTarget.checked })}
        />
        <Stack gap={6}>
          <Text fw={500}>{t("settings.boxColors")}</Text>
          {settings.colorByClan && (
            <Text size="sm" c="dimmed">
              {t("settings.boxColorsOff")}
            </Text>
          )}
          <SimpleGrid cols={2} spacing="sm">
            {SEXES.map((sex) => (
              <ColorInput
                key={sex}
                label={t(`sex.${sex}`)}
                value={settings.colors[sex]}
                format="hex"
                disabled={settings.colorByClan}
                withEyeDropper={false}
                swatches={Object.values(DEFAULT_BOX_COLORS)}
                onChangeEnd={(color) => {
                  if (/^#[0-9a-f]{6}$/i.test(color)) {
                    update({ colors: { ...settings.colors, [sex]: color.toLowerCase() } });
                  }
                }}
              />
            ))}
          </SimpleGrid>
          <Group>
            <Button
              variant="subtle"
              size="xs"
              disabled={settings.colorByClan}
              onClick={() => update({ colors: DEFAULT_BOX_COLORS })}
            >
              {t("settings.boxReset")}
            </Button>
          </Group>
        </Stack>
        <Stack gap={6}>
          <Text fw={500}>{t("settings.boxPreview")}</Text>
          <Group gap="md" aria-hidden inert>
            {EXAMPLES.map((person) => (
              <PersonBox
                key={person.id}
                person={person}
                clans={EXAMPLE_CLANS[person.id]}
                onSelect={noop}
                onOpen={noop}
                onMenu={noop}
              />
            ))}
          </Group>
        </Stack>
      </Stack>
    </Paper>
  );
}
