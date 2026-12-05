import { Button, Center, Group, Loader, Modal, Stack, Text, TextInput } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DEFAULT_FILTER, filterMedia } from "./mediaIndex";
import { MediaGrid } from "./MediaGrid";
import { useMediaList } from "./useMediaList";

interface MediaPickerProps {
  opened: boolean;
  /** Media already on the record: shown, but cannot be picked. */
  exclude: ReadonlySet<number>;
  onClose: () => void;
  onPick: (ids: number[]) => void;
}

/** Chooses media that are already in the tree, several at once (spec 6.9). */
export function MediaPicker({ opened, exclude, onClose, onPick }: MediaPickerProps) {
  const { t } = useTranslation();
  return (
    <Modal opened={opened} onClose={onClose} size="xl" title={t("media.pickTitle")}>
      {opened && <PickerBody exclude={exclude} onClose={onClose} onPick={onPick} />}
    </Modal>
  );
}

function PickerBody({ exclude, onClose, onPick }: Omit<MediaPickerProps, "opened">) {
  const { t } = useTranslation();
  const { items } = useMediaList();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const shown = useMemo(
    () => (items ? filterMedia(items, { ...DEFAULT_FILTER, query: deferred }) : []),
    [items, deferred],
  );

  if (!items) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  return (
    <Stack h="70vh">
      <TextInput
        leftSection={<IconSearch size={16} />}
        placeholder={t("media.searchPlaceholder")}
        aria-label={t("media.search")}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        data-autofocus
      />
      {items.length === 0 ? (
        <Text c="dimmed">{t("media.empty")}</Text>
      ) : (
        <MediaGrid
          items={shown}
          label={t("media.pickTitle")}
          selected={selected}
          disabled={exclude}
          onOpen={(media) =>
            setSelected((current) => {
              const next = new Set(current);
              if (!next.delete(media.id)) next.add(media.id);
              return next;
            })
          }
        />
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>
          {t("person.cancel")}
        </Button>
        <Button
          disabled={selected.size === 0}
          onClick={() => {
            onPick([...selected]);
            onClose();
          }}
        >
          {t("media.pickConfirm", { count: selected.size })}
        </Button>
      </Group>
    </Stack>
  );
}
