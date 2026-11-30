import {
  Alert,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  Overlay,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconFileExport, IconPlus, IconSearch, IconUpload } from "@tabler/icons-react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router";
import { pickFolder } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import { MEDIA_KINDS, mediaApi } from "../../api/media";
import { useOpenTree } from "../trees/treeContext";
import { MediaEditor } from "./MediaEditor";
import { MediaGrid } from "./MediaGrid";
import { DEFAULT_FILTER, filterMedia, MEDIA_SORTS, type MediaFilter } from "./mediaIndex";
import { useAddMedia } from "./useAddMedia";
import { useMediaList } from "./useMediaList";

/** The "Media" view: a gallery of every file in the tree (spec 6.8). */
export function MediaPage() {
  const { t } = useTranslation();
  const { tree, ready } = useOpenTree();
  const { items, error } = useMediaList();
  const [filter, setFilter] = useState<MediaFilter>(DEFAULT_FILTER);
  const query = useDeferredValue(filter.query);
  const [open, setOpen] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const { addFiles, busy, dialog } = useAddMedia();
  const dragging = useDropFiles((paths) => void addFiles(null, paths));

  const shown = useMemo(
    () => (items ? filterMedia(items, { ...filter, query }) : []),
    [items, filter, query],
  );

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  const update = (change: Partial<MediaFilter>) =>
    setFilter((current) => ({ ...current, ...change }));
  const total = items?.length ?? 0;

  const exportAll = async () => {
    const folder = await pickFolder(tree.folder);
    if (!folder) return;
    setExporting(true);
    try {
      const count = await mediaApi.exportAll(folder);
      notifications.show({ message: t("media.exported", { count, folder }), autoClose: 6000 });
    } catch (err) {
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 });
    } finally {
      setExporting(false);
    }
  };

  return (
    <Stack
      gap="md"
      pos="relative"
      h="calc(100dvh - var(--app-shell-header-height, 56px) - 2 * var(--mantine-spacing-lg))"
    >
      <Group justify="space-between" wrap="nowrap">
        <Title order={2}>
          {t("media.title")}
          {items && (
            <Text span c="dimmed" fz="lg" ml="xs">
              {t("media.count", { count: total })}
            </Text>
          )}
        </Title>
        <Group gap="xs" wrap="nowrap">
          <Button
            variant="default"
            leftSection={<IconFileExport size={16} />}
            onClick={() => void exportAll()}
            loading={exporting}
            disabled={total === 0}
          >
            {t("media.exportAll")}
          </Button>
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => void addFiles(null)}
            loading={busy}
          >
            {t("media.addFiles")}
          </Button>
        </Group>
      </Group>

      <Group gap="sm" align="flex-end">
        <TextInput
          flex={1}
          miw={220}
          leftSection={<IconSearch size={16} />}
          placeholder={t("media.searchPlaceholder")}
          aria-label={t("media.search")}
          value={filter.query}
          onChange={(event) => update({ query: event.currentTarget.value })}
        />
        <Select
          w={160}
          aria-label={t("media.kindFilter")}
          data={[
            { value: "all", label: t("media.allKinds") },
            ...MEDIA_KINDS.map((kind) => ({ value: kind, label: t(`media.kindsPlural.${kind}`) })),
          ]}
          value={filter.kind}
          onChange={(value) => update({ kind: (value ?? "all") as MediaFilter["kind"] })}
          allowDeselect={false}
        />
        <Select
          w={190}
          aria-label={t("media.sortBy")}
          data={MEDIA_SORTS.map((sort) => ({ value: sort, label: t(`media.sorts.${sort}`) }))}
          value={filter.sort}
          onChange={(value) => update({ sort: (value ?? "added") as MediaFilter["sort"] })}
          allowDeselect={false}
        />
        <Checkbox
          mb={8}
          label={t("media.unlinkedOnly")}
          checked={filter.unlinkedOnly}
          onChange={(event) => update({ unlinkedOnly: event.currentTarget.checked })}
        />
      </Group>

      {error !== null && !items ? (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      ) : !items ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : total === 0 ? (
        <Paper withBorder p="xl">
          <Stack align="center" gap="sm">
            <Text c="dimmed" ta="center">
              {t("media.empty")}
            </Text>
            <Button variant="light" onClick={() => void addFiles(null)}>
              {t("media.addFiles")}
            </Button>
          </Stack>
        </Paper>
      ) : shown.length === 0 ? (
        <Text c="dimmed">{t("media.nothingFound")}</Text>
      ) : (
        <MediaGrid items={shown} label={t("media.title")} onOpen={(media) => setOpen(media.id)} />
      )}

      {dragging && (
        <Overlay color="var(--mantine-color-body)" backgroundOpacity={0.85} radius="md" center>
          <Stack align="center" gap="xs">
            <IconUpload size={48} stroke={1.5} />
            <Text fw={500}>{t("media.dropHere")}</Text>
          </Stack>
        </Overlay>
      )}
      {dialog}
      <MediaEditor opened={open !== null} mediaId={open} onClose={() => setOpen(null)} />
    </Stack>
  );
}

/**
 * Files dragged from Windows onto the window (Tauri gives their paths). Returns
 * whether files are being dragged over the window right now.
 */
function useDropFiles(onDrop: (paths: string[]) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const handler = useRef(onDrop);
  useEffect(() => {
    handler.current = onDrop;
  });

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let stopped = false;
    try {
      getCurrentWebview()
        .onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setDragging(true);
          } else {
            setDragging(false);
            if (payload.type === "drop" && payload.paths.length > 0) {
              handler.current(payload.paths);
            }
          }
        })
        .then((stop) => {
          if (stopped) stop();
          else unlisten = stop;
        })
        .catch(() => {});
    } catch {
      // Not inside Tauri (tests): no dragging from Windows.
    }
    return () => {
      stopped = true;
      unlisten?.();
    };
  }, []);

  return dragging;
}
