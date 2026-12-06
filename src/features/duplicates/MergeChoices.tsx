import { Group, Radio, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { MergeBoth } from "../../api/duplicates";

/** A field whose two values differ: the user picks one (or both). */
export interface MergeRow<F extends string> {
  field: F;
  label: string;
  first: ReactNode;
  second: ReactNode;
  /** Both can stay (notes, births, deaths). */
  both?: boolean;
}

/** The choices of a merge, one group of options per field that differs. */
export function MergeChoices<F extends string>({
  rows,
  choice,
  onChange,
}: {
  rows: MergeRow<F>[];
  choice: Record<F, MergeBoth>;
  onChange: (field: F, value: MergeBoth) => void;
}) {
  const { t } = useTranslation();
  if (rows.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {t("duplicates.noChoice")}
      </Text>
    );
  }
  return (
    <Stack gap="md">
      {rows.map((row) => (
        <Radio.Group
          key={row.field}
          label={row.label}
          value={choice[row.field]}
          onChange={(value) => onChange(row.field, value as MergeBoth)}
        >
          <Group mt={6} gap="xl" align="flex-start" wrap="nowrap">
            <Radio value="keep" label={row.first} style={{ flex: 1 }} />
            <Radio value="other" label={row.second} style={{ flex: 1 }} />
            {row.both && <Radio value="both" label={t("duplicates.both")} />}
          </Group>
        </Radio.Group>
      ))}
    </Stack>
  );
}
