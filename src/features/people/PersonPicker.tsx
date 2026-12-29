import { CloseButton, Combobox, Group, Text, TextInput, useCombobox } from "@mantine/core";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { matchesKeys, queryKeys } from "../../lib/search";
import type { PeopleIndex } from "./usePeopleIndex";

/** Most suggestions shown at once. */
const MAX_SUGGESTIONS = 30;

interface PersonPickerProps {
  label: string;
  /** Instead of the usual hint, where there is little room. */
  placeholder?: string;
  value: number | null;
  onChange: (personId: number | null) => void;
  people: PeopleIndex;
  /** People who cannot be chosen (e.g. the person themself). */
  exclude?: ReadonlySet<number>;
  error?: string;
}

/** Chooses a person of the tree by name (Latin ↔ Cyrillic, like the people list). */
export function PersonPicker({
  label,
  placeholder,
  value,
  onChange,
  people,
  exclude,
  error,
}: PersonPickerProps) {
  const { t } = useTranslation();
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  // What is typed while searching; null shows the chosen person.
  const [search, setSearch] = useState<string | null>(null);
  const selected = value === null ? undefined : people.byId.get(value);
  const text = search ?? (selected ? withYears(selected.name, selected.years) : "");

  const suggestions = useMemo(() => {
    const keys = queryKeys(search ?? "");
    return people.options
      .filter((option) => !exclude?.has(option.person.id))
      .filter((option) => keys.length === 0 || matchesKeys(option.searchKey, keys))
      .slice(0, MAX_SUGGESTIONS);
  }, [people, search, exclude]);

  return (
    <Combobox
      store={combobox}
      onOptionSubmit={(id) => {
        onChange(Number(id));
        setSearch(null);
        combobox.closeDropdown();
      }}
    >
      <Combobox.Target>
        <TextInput
          label={label}
          placeholder={placeholder ?? t("relatives.personPlaceholder")}
          value={text}
          error={error}
          onChange={(event) => {
            setSearch(event.currentTarget.value);
            if (value !== null) onChange(null);
            combobox.openDropdown();
            combobox.updateSelectedOptionIndex();
          }}
          onClick={() => combobox.openDropdown()}
          onFocus={() => combobox.openDropdown()}
          onBlur={() => {
            setSearch(null);
            combobox.closeDropdown();
          }}
          rightSection={
            value !== null && (
              <CloseButton
                size="sm"
                aria-label={t("places.clear")}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onChange(null)}
              />
            )
          }
        />
      </Combobox.Target>
      <Combobox.Dropdown hidden={suggestions.length === 0}>
        <Combobox.Options mah={260} style={{ overflowY: "auto" }}>
          {suggestions.map((option) => (
            <Combobox.Option key={option.person.id} value={String(option.person.id)}>
              <Group justify="space-between" wrap="nowrap" gap="sm">
                <Text size="sm">{option.name}</Text>
                <Text size="xs" c="dimmed">
                  {option.years}
                </Text>
              </Group>
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}

function withYears(name: string, years: string): string {
  return years ? `${name} (${years})` : name;
}
