import { ActionIcon, Group, Menu, Stack, Text, Tooltip, UnstyledButton } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconFolderOpen,
  IconPhotoPlus,
  IconPhotoSearch,
  IconUserCircle,
  IconX,
} from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import { mediaApi, type MediaOwner, type MediaSummary } from "../../api/media";
import { useOpenTree } from "../trees/treeContext";
import classes from "./MediaStrip.module.css";
import { MediaEditor } from "./MediaEditor";
import { mediaTitle } from "./mediaIndex";
import { MediaPicker } from "./MediaPicker";
import { MediaThumb } from "./MediaThumb";
import { useAddMedia } from "./useAddMedia";
import { useOwnerMedia } from "./useMediaList";

interface MediaStripProps {
  owner: MediaOwner;
  /** The media of the record, if the parent loads them (else the strip does). */
  media?: MediaSummary[];
  /** For a person: offers "make profile photo" on pictures. */
  onMakeProfilePhoto?: (media: MediaSummary) => void;
  /** Small thumbnails and no text when empty (events in the profile). */
  compact?: boolean;
  /** Names the record for screen readers ("Медия: Раждане"). */
  label: string;
}

/**
 * The "Media" row of a record (spec 6.9): thumbnails that open the media form, a ×
 * that takes a file off the record, and "Add" for files from the computer or from the
 * tree. Every action is saved at once as one undo step.
 */
export function MediaStrip({ owner, media, onMakeProfilePhoto, compact, label }: MediaStripProps) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const loaded = useOwnerMedia(media === undefined ? [owner] : []);
  const items = media ?? loaded?.[0] ?? [];
  const { addFiles, busy, dialog } = useAddMedia();
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const size = compact ? 48 : 72;

  const act = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (error) {
      notifications.show({ color: "red", message: errorMessage(t, error), autoClose: 8000 });
    }
  };

  const addMenu = (
    <Menu position="bottom-start" withinPortal>
      <Menu.Target>
        {compact ? (
          <Tooltip label={t("media.add")}>
            <ActionIcon
              variant="subtle"
              aria-label={t("media.addTo", { name: label })}
              loading={busy}
            >
              <IconPhotoPlus size={18} />
            </ActionIcon>
          </Tooltip>
        ) : (
          <UnstyledButton
            className={classes.addTile}
            style={{ width: size, height: size }}
            aria-label={t("media.addTo", { name: label })}
            disabled={busy}
          >
            <IconPhotoPlus size={24} stroke={1.5} />
          </UnstyledButton>
        )}
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconFolderOpen size={16} />} onClick={() => void addFiles(owner)}>
          {t("media.fromComputer")}
        </Menu.Item>
        <Menu.Item leftSection={<IconPhotoSearch size={16} />} onClick={() => setPicking(true)}>
          {t("media.fromTree")}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );

  return (
    <Stack gap={4}>
      <Group gap="xs" role="list" aria-label={t("media.of", { name: label })}>
        {items.map((item) => (
          <div key={item.id} className={classes.item} role="listitem">
            <UnstyledButton
              onClick={() => setOpen(item.id)}
              aria-label={mediaTitle(item)}
              title={mediaTitle(item)}
            >
              <MediaThumb media={item} size={size} />
            </UnstyledButton>
            <ActionIcon
              className={classes.remove}
              size="xs"
              radius="xl"
              variant="default"
              aria-label={t("media.unlinkFrom", { name: mediaTitle(item) })}
              onClick={() => void act(async () => changed(await mediaApi.unlink(item.id, owner)))}
            >
              <IconX size={12} />
            </ActionIcon>
            {onMakeProfilePhoto && item.thumbnail && (
              <Tooltip label={t("photo.make")}>
                <ActionIcon
                  className={classes.photo}
                  size="xs"
                  radius="xl"
                  variant="default"
                  aria-label={t("photo.makeFrom", { name: mediaTitle(item) })}
                  onClick={() => onMakeProfilePhoto(item)}
                >
                  <IconUserCircle size={12} />
                </ActionIcon>
              </Tooltip>
            )}
          </div>
        ))}
        {addMenu}
      </Group>
      {!compact && items.length === 0 && (
        <Text size="sm" c="dimmed">
          {t("media.none")}
        </Text>
      )}
      {dialog}
      <MediaPicker
        opened={picking}
        exclude={new Set(items.map((item) => item.id))}
        onClose={() => setPicking(false)}
        onPick={(ids) => void act(async () => changed(await mediaApi.link(ids, owner)))}
      />
      <MediaEditor opened={open !== null} mediaId={open} onClose={() => setOpen(null)} />
    </Stack>
  );
}
