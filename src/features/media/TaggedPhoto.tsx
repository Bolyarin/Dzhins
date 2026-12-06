import { CloseButton } from "@mantine/core";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { CROP_SCALE, type Crop } from "../../api/media";
import classes from "./TaggedPhoto.module.css";

export interface ShownTag {
  personId: number;
  area: Crop;
  name: string;
}

interface TaggedPhotoProps {
  src: string;
  alt: string;
  tags: ShownTag[];
  /** Drawing rectangles with the mouse, and × on the tags. */
  tagging?: boolean;
  /** A rectangle waiting for its person. */
  draft?: Crop | null;
  onDraw?: (area: Crop) => void;
  onRemove?: (personId: number) => void;
  imageStyle?: CSSProperties;
}

/** A rectangle smaller than this (in ten-thousandths) is a click, not a face. */
const SMALLEST = 150;

function areaStyle(area: Crop): CSSProperties {
  const percent = (value: number) => `${(value / CROP_SCALE) * 100}%`;
  return {
    left: percent(area.x),
    top: percent(area.y),
    width: percent(area.width),
    height: percent(area.height),
  };
}

/** A photo with the people marked on it (spec 5.8, 6.8). */
export function TaggedPhoto({
  src,
  alt,
  tags,
  tagging = false,
  draft = null,
  onDraw,
  onRemove,
  imageStyle,
}: TaggedPhotoProps) {
  const { t } = useTranslation();
  const imageRef = useRef<HTMLImageElement>(null);
  const [drawing, setDrawing] = useState<Crop | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  /** The point of a mouse event in ten-thousandths of the picture, kept inside it. */
  const pointOf = (event: { clientX: number; clientY: number }) => {
    const box = imageRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return null;
    const scale = (value: number, size: number) =>
      Math.round(Math.min(1, Math.max(0, value / size)) * CROP_SCALE);
    return {
      x: scale(event.clientX - box.left, box.width),
      y: scale(event.clientY - box.top, box.height),
    };
  };

  const start = (event: MouseEvent<HTMLDivElement>) => {
    if (!tagging || event.button !== 0) return;
    const from = pointOf(event);
    if (!from) return;
    event.preventDefault();
    const areaTo = (to: { x: number; y: number }): Crop => ({
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      width: Math.abs(to.x - from.x),
      height: Math.abs(to.y - from.y),
    });
    const move = (moved: globalThis.MouseEvent) => {
      const to = pointOf(moved);
      if (to) setDrawing(areaTo(to));
    };
    const up = (released: globalThis.MouseEvent) => {
      stop.current?.();
      setDrawing(null);
      const to = pointOf(released);
      if (!to) return;
      const area = areaTo(to);
      if (area.width >= SMALLEST && area.height >= SMALLEST) onDraw?.(area);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    stop.current = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      stop.current = null;
    };
  };

  const shownDraft = drawing ?? draft;
  return (
    <div
      className={tagging ? `${classes.frame} ${classes.tagging}` : classes.frame}
      onMouseDown={start}
    >
      <img
        ref={imageRef}
        src={src}
        alt={alt}
        draggable={false}
        className={classes.image}
        style={imageStyle}
      />
      {tags.map((tag) => (
        <div key={tag.personId} className={classes.tag} style={areaStyle(tag.area)}>
          <span className={classes.name}>{tag.name}</span>
          {tagging && onRemove && (
            <CloseButton
              size="xs"
              className={classes.remove}
              aria-label={t("media.untag", { name: tag.name })}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={() => onRemove(tag.personId)}
            />
          )}
        </div>
      ))}
      {shownDraft && (
        <div className={`${classes.tag} ${classes.draft}`} style={areaStyle(shownDraft)} />
      )}
    </div>
  );
}
