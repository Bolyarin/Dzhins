import { TextInput } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { parseTime } from "./eventRows";

interface TimeInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

/**
 * A 24-hour time typed as text. Not `type="time"`: that one follows the display language of
 * the web view and asks for AM or PM. A time that cannot be read stops the save.
 */
export function TimeInput({ label, value, onChange }: TimeInputProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  // No error while the time is still being typed.
  const [checked, setChecked] = useState(false);
  const time = parseTime(value);
  const error = time === null ? t("events.timeInvalid") : "";

  useEffect(() => input.current?.setCustomValidity(error), [error]);

  return (
    <TextInput
      ref={input}
      label={label}
      placeholder={t("events.timePlaceholder")}
      autoComplete="off"
      value={value}
      onChange={(event) => {
        setChecked(false);
        onChange(event.currentTarget.value);
      }}
      onBlur={() => {
        setChecked(true);
        if (time !== null && time !== value) onChange(time);
      }}
      onInvalid={() => setChecked(true)}
      error={checked && error}
    />
  );
}
