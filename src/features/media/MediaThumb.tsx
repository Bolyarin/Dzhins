import { Center } from "@mantine/core";
import {
  IconFile,
  IconFileText,
  IconMovie,
  IconMusic,
  IconPhoto,
  type Icon,
} from "@tabler/icons-react";
import { useState } from "react";
import { mediaUrls, type MediaKind } from "../../api/media";
import { mediaTitle } from "./mediaIndex";

const ICONS: Record<MediaKind, Icon> = {
  photo: IconPhoto,
  document: IconFileText,
  audio: IconMusic,
  video: IconMovie,
  other: IconFile,
};

interface MediaThumbProps {
  media: { key: string; thumbnail: boolean; kind: MediaKind; title: string; fileName: string };
  /** Side of the square, in pixels; omitted to fill the parent. */
  size?: number;
}

/** A square thumbnail of a media item, or an icon for its kind (spec 5.8). */
export function MediaThumb({ media, size }: MediaThumbProps) {
  const [broken, setBroken] = useState(false);
  const box =
    size === undefined ? { width: "100%", aspectRatio: "1" } : { width: size, height: size };
  if (media.thumbnail && !broken) {
    return (
      <img
        src={mediaUrls.thumbnail(media.key)}
        alt={mediaTitle(media)}
        loading="lazy"
        draggable={false}
        onError={() => setBroken(true)}
        style={{
          ...box,
          display: "block",
          objectFit: "cover",
          borderRadius: "var(--mantine-radius-sm)",
          background: "var(--mantine-color-default-hover)",
        }}
      />
    );
  }
  const KindIcon = ICONS[media.kind];
  return (
    <Center
      role="img"
      aria-label={mediaTitle(media)}
      style={{
        ...box,
        borderRadius: "var(--mantine-radius-sm)",
        background: "var(--mantine-color-default-hover)",
        color: "var(--mantine-color-dimmed)",
      }}
    >
      <KindIcon size={size === undefined ? 48 : Math.max(16, size / 2.5)} stroke={1.5} />
    </Center>
  );
}
