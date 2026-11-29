import { CloseButton, Combobox, Group, Text, TextInput, useCombobox } from "@mantine/core";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { exactPlace, findPlaces, type PlaceIndex } from "./placeIndex";
import type { PlaceValue } from "./placeValue";

/** Most suggestions shown at once. */
const MAX_SUGGESTIONS = 30;

interface PlaceInputProps {
  label: string;
  value: PlaceValue;
  onChange: (value: PlaceValue) => void;
  index: PlaceIndex;
  /** Places that cannot be chosen (a place and its sub-places when choosing its parent). */
  exclude?: ReadonlySet<number>;
  /**
   * Whether text that matches no place is a new place (events: created on save, spec
   * 5.5) or a mistake (the parent of a place must already exist).
   */
  allowNew?: boolean;
}

/** A place field that suggests the places of the tree while typing. */
export function PlaceInput({
  label,
  value,
  onChange,
  index,
  exclude,
  allowNew = true,
}: PlaceInputProps) {
  const { t } = useTranslation();
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });

  // Once a place is chosen, the field shows its full name; suggest everything again then.
  const suggestions = useMemo(
    () =>
      findPlaces(index, value.id === null ? value.text : "")
        .filter((item) => !exclude?.has(item.place.id))
        .slice(0, MAX_SUGGESTIONS),
    [index, value, exclude],
  );

  const typed = value.text.trim() !== "" && value.id === null;
  const hint = typed && allowNew ? t("places.newPlaceHint") : undefined;
  const error = typed && !allowNew ? t("places.pickFromList") : undefined;

  const choose = (text: string) => {
    const exact = exactPlace(index, text);
    const id = exact && !exclude?.has(exact.place.id) ? exact.place.id : null;
    onChange({ id, text });
  };

  return (
    <Combobox
      store={combobox}
      onOptionSubmit={(id) => {
        const item = index.byId.get(Number(id));
        if (item) onChange({ id: item.place.id, text: item.title });
        combobox.closeDropdown();
      }}
    >
      <Combobox.Target>
        <TextInput
          label={label}
          value={value.text}
          placeholder={allowNew ? t("places.inputPlaceholder") : undefined}
          onChange={(event) => {
            choose(event.currentTarget.value);
            combobox.openDropdown();
            combobox.updateSelectedOptionIndex();
          }}
          onClick={() => combobox.openDropdown()}
          onFocus={() => combobox.openDropdown()}
          onBlur={() => combobox.closeDropdown()}
          description={hint}
          error={error}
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
        <Combobox.Options mah={260} style={{ overflowY: "auto" }}>
          {suggestions.map((item) => (
            <Combobox.Option key={item.place.id} value={String(item.place.id)}>
              <Group justify="space-between" wrap="nowrap" gap="sm">
                <Text size="sm">{item.title}</Text>
                <Text size="xs" c="dimmed">
                  {t(`placeKinds.${item.place.kind}`)}
                </Text>
              </Group>
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
