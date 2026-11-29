import { TextInput, type TextInputProps } from "@mantine/core";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { MAX_DATE_TEXT_CHARS, parseDate } from "../../lib/dates";
import { useFormatDate } from "./dateFormat";

interface DateInputProps extends Omit<TextInputProps, "value" | "onChange" | "description"> {
  value: string;
  onChange: (value: string) => void;
}

/**
 * A date typed as text (spec 5.4). Below the field it says how the text was understood,
 * or that it will be kept as free text.
 */
export function DateInput({ value, onChange, ...props }: DateInputProps) {
  const { t } = useTranslation();
  const format = useFormatDate();
  const result = useMemo(() => parseDate(value), [value]);

  let description: string | undefined;
  let warning = false;
  if (result.status === "date") {
    description = t("dates.understood", { date: format(result.value, true) });
  } else if (result.status === "text") {
    description = t(`dates.${result.reason}`);
    warning = true;
  }

  return (
    <TextInput
      placeholder={t("dates.placeholder")}
      {...props}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
      maxLength={MAX_DATE_TEXT_CHARS}
      description={description}
      inputWrapperOrder={["label", "input", "description", "error"]}
      styles={warning ? { description: { color: "var(--mantine-color-orange-text)" } } : undefined}
    />
  );
}
