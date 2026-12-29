import { Button, Modal, Stack, Table, Text } from "@mantine/core";
import { IconVocabulary } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Language } from "../../i18n";
import { useStoredValue } from "../settings/preferences";
import { glossary } from "./kinshipExplanations";
import { useKinshipWords, wordSetsSetting } from "./kinshipWordSets";

/** "Речник": every word of the set in use with its explanation (spec 7.3). */
export function GlossaryButton({ language }: { language: Language }) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Button
        variant="default"
        leftSection={<IconVocabulary size={16} />}
        onClick={() => setOpened(true)}
      >
        {t("glossary.open")}
      </Button>
      <Modal opened={opened} onClose={() => setOpened(false)} title={t("glossary.title")} size="xl">
        <Glossary language={language} />
      </Modal>
    </>
  );
}

function Glossary({ language }: { language: Language }) {
  const { t } = useTranslation();
  const words = useKinshipWords();
  const { active, sets } = useStoredValue(wordSetsSetting);
  const name = sets.find((set) => set.id === active)?.name ?? t("kinshipWords.standard");
  const groups = useMemo(() => glossary(language, words), [language, words]);
  return (
    <Stack gap="lg">
      {/* The English words are the same whatever set is in use. */}
      {language === "bg" && (
        <Text size="sm" c="dimmed">
          {t("glossary.set", { name })}
        </Text>
      )}
      {groups.map((group) => (
        <Stack key={group.id} gap={4}>
          <Text fw={500} id={`glossary-${group.id}`}>
            {group.id === "derived" ? t("glossary.derived") : t(`kinshipWords.groups.${group.id}`)}
          </Text>
          <Table
            aria-labelledby={`glossary-${group.id}`}
            layout="fixed"
            verticalSpacing={4}
            withRowBorders={false}
          >
            <Table.Thead>
              <Table.Tr>
                <Table.Th w="35%">{t("kinshipWords.word")}</Table.Th>
                <Table.Th>{t("glossary.explanation")}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {group.entries.map(({ id, word, explanation }) => (
                <Table.Tr key={id}>
                  <Table.Th scope="row" style={{ overflowWrap: "anywhere" }}>
                    {word}
                  </Table.Th>
                  <Table.Td style={{ overflowWrap: "anywhere" }}>{explanation}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Stack>
      ))}
    </Stack>
  );
}
