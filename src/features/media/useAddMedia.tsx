import { Button, Group, Modal, Progress, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { pickFiles } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import { mediaApi, type MediaOwner, type StoredFile } from "../../api/media";
import { useOpenTree } from "../trees/treeContext";

/** How many files are copied at the same time. */
const PARALLEL = 3;

/** The progress window shows up only if adding takes longer than this. */
const SHOW_PROGRESS_AFTER_MS = 400;

/** Most failed file names listed in the message. */
const MAX_LISTED = 8;

interface Progress {
  done: number;
  total: number;
}

export interface AddMedia {
  /**
   * Adds files as media items in one undo step, connected with `owner` if given.
   * Without `paths` it asks for the files first. Resolves to the new ids.
   */
  addFiles: (owner: MediaOwner | null, paths?: string[]) => Promise<number[]>;
  busy: boolean;
  /** The progress window; render it somewhere. */
  dialog: ReactNode;
}

/**
 * Adding files (spec 6.8): each file is copied into the tree with its thumbnail, a few
 * at a time, with a progress bar and a cancel button; then all of them become media
 * items in one undo step. Cancelling adds nothing.
 */
export function useAddMedia(): AddMedia {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [visible, setVisible] = useState(false);
  const cancelled = useRef(false);

  const addFiles = useCallback(
    async (owner: MediaOwner | null, given?: string[]): Promise<number[]> => {
      let paths: string[];
      try {
        paths = given ?? (await pickFiles());
      } catch (error) {
        notifications.show({ color: "red", message: errorMessage(t, error), autoClose: 8000 });
        return [];
      }
      if (paths.length === 0) return [];
      cancelled.current = false;
      const total = paths.length;
      setProgress({ done: 0, total });
      const timer = setTimeout(() => setVisible(true), SHOW_PROGRESS_AFTER_MS);
      const stored: (StoredFile | null)[] = paths.map(() => null);
      const failed: string[] = [];
      let next = 0;
      let done = 0;
      const worker = async () => {
        while (!cancelled.current && next < total) {
          const index = next++;
          const path = paths[index] ?? "";
          try {
            stored[index] = await mediaApi.storeFile(path);
          } catch {
            failed.push(fileName(path));
          }
          done++;
          setProgress({ done, total });
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.min(PARALLEL, total) }, worker));
        if (cancelled.current) return [];
        const files = stored.filter((file): file is StoredFile => file !== null);
        let ids: number[] = [];
        if (files.length > 0) {
          const result = await mediaApi.create(files, owner);
          changed(result.history);
          ids = result.value;
        }
        if (failed.length > 0) {
          const listed = failed.slice(0, MAX_LISTED).join(", ");
          notifications.show({
            color: "orange",
            title: t("media.addFailed", { count: failed.length }),
            message: failed.length > MAX_LISTED ? `${listed}…` : listed,
            autoClose: 10000,
          });
        }
        return ids;
      } catch (error) {
        notifications.show({ color: "red", message: errorMessage(t, error), autoClose: 8000 });
        return [];
      } finally {
        clearTimeout(timer);
        setVisible(false);
        setProgress(null);
      }
    },
    [changed, t],
  );

  const dialog = (
    <Modal
      opened={visible && progress !== null}
      onClose={() => {}}
      withCloseButton={false}
      closeOnClickOutside={false}
      closeOnEscape={false}
      title={t("media.adding")}
    >
      {progress && (
        <Stack>
          <Progress value={(progress.done / progress.total) * 100} animated />
          <Text size="sm">
            {t("media.addingProgress", { done: progress.done, total: progress.total })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => (cancelled.current = true)}>
              {t("person.cancel")}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );

  return { addFiles, busy: progress !== null, dialog };
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
