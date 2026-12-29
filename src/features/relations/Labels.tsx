import {
  ActionIcon,
  Badge,
  Button,
  Checkbox,
  ColorSwatch,
  Divider,
  Group,
  Popover,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconCheck, IconTag } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import {
  LABEL_COLORS,
  MAX_LABEL_CHARS,
  relationsApi,
  type Label,
  type LabelColor,
} from "../../api/relations";
import { useOpenTree } from "../trees/treeContext";
import { labelColor, labelError } from "./labelTexts";

/** The labels with these ids, as coloured badges (by name). */
export function LabelBadges({
  ids,
  labels,
  size = "sm",
}: {
  ids: readonly number[];
  labels: readonly Label[] | null;
  size?: "xs" | "sm";
}) {
  const shown = (labels ?? []).filter((label) => ids.includes(label.id));
  if (shown.length === 0) return null;
  return (
    <Group gap={4} wrap="nowrap">
      {shown.map((label) => (
        <Badge key={label.id} color={label.color} variant="light" size={size} tt="none">
          {label.name}
        </Badge>
      ))}
    </Group>
  );
}

/** One of the 12 colours of a label. */
export function LabelColorPicker({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (color: LabelColor) => void;
  label: string;
}) {
  const { t } = useTranslation();
  return (
    <Group gap={6} role="radiogroup" aria-label={label}>
      {LABEL_COLORS.map((color) => (
        <ColorSwatch
          key={color}
          component="button"
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={t(`labels.colors.${color}`)}
          color={labelColor(color)}
          size={22}
          style={{ cursor: "pointer", color: "white" }}
          onClick={() => onChange(color)}
        >
          {value === color && <IconCheck size={14} />}
        </ColorSwatch>
      ))}
    </Group>
  );
}

/** A name and a colour for a new label; `onCreated` gets its id. */
export function NewLabelForm({ onCreated }: { onCreated?: (id: number) => Promise<void> }) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const [name, setName] = useState("");
  const [color, setColor] = useState<LabelColor>("blue");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { value, history } = await relationsApi.createLabel({ name, color });
      changed(history);
      setName("");
      await onCreated?.(value);
    } catch (err) {
      setError(labelError(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="xs">
      <Group gap="xs" align="flex-start" wrap="nowrap">
        <TextInput
          aria-label={t("labels.new")}
          placeholder={t("labels.new")}
          value={name}
          maxLength={MAX_LABEL_CHARS}
          error={error}
          style={{ flex: 1 }}
          onChange={(event) => {
            setName(event.currentTarget.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void create();
          }}
        />
        <Button onClick={() => void create()} loading={busy} disabled={!name.trim()}>
          {t("labels.create")}
        </Button>
      </Group>
      <LabelColorPicker value={color} onChange={setColor} label={t("labels.color")} />
    </Stack>
  );
}

/** The "Етикети" button of a profile: puts labels on and takes them off (spec 5.12). */
export function LabelsButton({
  personId,
  current,
  labels,
}: {
  personId: number;
  current: readonly number[];
  labels: readonly Label[] | null;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();

  const save = async (ids: number[]) => {
    try {
      changed(await relationsApi.setPersonLabels(personId, ids));
    } catch (err) {
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 });
    }
  };

  return (
    <Popover position="bottom-end" shadow="md" width={320} withinPortal trapFocus>
      <Popover.Target>
        <Button variant="default" leftSection={<IconTag size={16} />}>
          {t("labels.button")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="sm">
          {labels && labels.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("labels.none")}
            </Text>
          ) : (
            <Stack gap={6} role="group" aria-label={t("labels.title")}>
              {(labels ?? []).map((label) => (
                <Checkbox
                  key={label.id}
                  color={label.color}
                  checked={current.includes(label.id)}
                  onChange={(event) =>
                    void save(
                      event.currentTarget.checked
                        ? [...current, label.id]
                        : current.filter((id) => id !== label.id),
                    )
                  }
                  label={
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <ColorSwatch color={labelColor(label.color)} size={10} aria-hidden />
                      {label.name}
                    </span>
                  }
                />
              ))}
            </Stack>
          )}
          <Divider />
          <NewLabelForm onCreated={(id) => save([...current, id])} />
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/** For the tree settings: an icon button that opens the colours of a label (or a clan). */
export function LabelColorButton({
  label,
  onChange,
}: {
  label: Pick<Label, "name" | "color">;
  onChange: (color: LabelColor) => void;
}) {
  const { t } = useTranslation();
  return (
    <Popover position="bottom-start" shadow="md" withinPortal>
      <Popover.Target>
        <ActionIcon
          variant="subtle"
          aria-label={t("labels.colorOf", { name: label.name })}
          size="lg"
        >
          <ColorSwatch color={labelColor(label.color)} size={20} />
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown>
        <LabelColorPicker
          value={label.color}
          onChange={onChange}
          label={t("labels.colorOf", { name: label.name })}
        />
      </Popover.Dropdown>
    </Popover>
  );
}
