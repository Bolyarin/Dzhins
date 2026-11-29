import { CloseButton, Combobox, Text, TextInput, useCombobox } from "@mantine/core";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { matchesKeys, queryKeys } from "../../lib/search";
import type { SourceValue } from "./citationRows";

/** Something to choose: a source or a repository. */
export interface NamedOption {
  id: number;
  label: string;
  description?: string;
  searchKey: string;
}

/** Most suggestions shown at once. */
const MAX_SUGGESTIONS = 30;

interface NamedRefInputProps {
  label: string;
  value: SourceValue;
  onChange: (value: SourceValue) => void;
  /** Sorted the way they are shown. */
  options: NamedOption[];
  /** Said under the field when the typed text is not in the list (it is created on save). */
  newHint: string;
}

/** Chooses a record from a list, or takes a new name that is created on save. */
export function NamedRefInput({ label, value, onChange, options, newHint }: NamedRefInputProps) {
  const { t } = useTranslation();
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  const suggestions = useMemo(() => {
    const keys = queryKeys(value.id === null ? value.text : "");
    return options
      .filter((option) => keys.length === 0 || matchesKeys(option.searchKey, keys))
      .slice(0, MAX_SUGGESTIONS);
  }, [options, value]);
  const typed = value.id === null && value.text.trim() !== "";

  const type = (text: string) => {
    const wanted = text.trim().toLowerCase();
    const exact = options.find((option) => option.label.toLowerCase() === wanted);
    onChange({ id: exact ? exact.id : null, text });
  };

  return (
    <Combobox
      store={combobox}
      onOptionSubmit={(id) => {
        const option = options.find((candidate) => candidate.id === Number(id));
        if (option) onChange({ id: option.id, text: option.label });
        combobox.closeDropdown();
      }}
    >
      <Combobox.Target>
        <TextInput
          label={label}
          value={value.text}
          onChange={(event) => {
            type(event.currentTarget.value);
            combobox.openDropdown();
            combobox.updateSelectedOptionIndex();
          }}
          onClick={() => combobox.openDropdown()}
          onFocus={() => combobox.openDropdown()}
          onBlur={() => combobox.closeDropdown()}
          description={typed ? newHint : undefined}
          inputWrapperOrder={["label", "input", "description", "error"]}
          rightSection={
            value.text !== "" && (
              <CloseButton
                size="sm"
                aria-label={t("places.clear")}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onChange({ id: null, text: "" })}
              />
            )
          }
        />
      </Combobox.Target>
      <Combobox.Dropdown hidden={suggestions.length === 0}>
        <Combobox.Options mah={240} style={{ overflowY: "auto" }}>
          {suggestions.map((option) => (
            <Combobox.Option key={option.id} value={String(option.id)}>
              <Text size="sm">{option.label}</Text>
              {option.description && (
                <Text size="xs" c="dimmed">
                  {option.description}
                </Text>
              )}
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
