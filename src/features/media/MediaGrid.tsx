import { Checkbox, Text, UnstyledButton } from "@mantine/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MediaSummary } from "../../api/media";
import { useFormatDate } from "../dates/dateFormat";
import classes from "./MediaGrid.module.css";
import { mediaTitle } from "./mediaIndex";
import { MediaThumb } from "./MediaThumb";

/** Narrowest card, in pixels. */
const MIN_CARD = 150;
const GAP = 12;
/** Height of the title and date under a thumbnail. */
const CAPTION = 48;

interface MediaGridProps {
  items: readonly MediaSummary[];
  onOpen: (media: MediaSummary) => void;
  /** Picking: the chosen items get a tick, a click toggles. */
  selected?: ReadonlySet<number>;
  /** Items that cannot be picked (e.g. already on the record). */
  disabled?: ReadonlySet<number>;
  label: string;
}

/**
 * The gallery: thumbnails in as many columns as fit. Only the visible rows are in the
 * page, so thousands of files scroll smoothly (spec 6.8).
 */
export function MediaGrid({ items, onOpen, selected, disabled, label }: MediaGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const columns = Math.max(1, Math.floor((width - 2 * GAP + GAP) / (MIN_CARD + GAP)));
  const card = Math.max(MIN_CARD, (width - 2 * GAP - GAP * (columns - 1)) / columns);
  const rowHeight = Math.round(card + CAPTION + GAP);
  const rowCount = Math.ceil(items.length / columns);

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 3,
  });
  useEffect(() => virtualizer.measure(), [virtualizer, rowHeight]);

  return (
    <div
      ref={scrollRef}
      className={classes.scroller}
      data-virtual-scroll
      role="list"
      aria-label={label}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((row) => (
          <div
            key={row.key}
            className={classes.row}
            style={{
              transform: `translateY(${row.start}px)`,
              height: rowHeight,
              gridTemplateColumns: `repeat(${columns}, ${card}px)`,
            }}
          >
            {items.slice(row.index * columns, row.index * columns + columns).map((media) => (
              <MediaCard
                key={media.id}
                media={media}
                onOpen={onOpen}
                picking={selected !== undefined}
                checked={selected?.has(media.id) ?? false}
                disabled={disabled?.has(media.id) ?? false}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

const MediaCard = memo(function MediaCard({
  media,
  onOpen,
  picking,
  checked,
  disabled,
}: {
  media: MediaSummary;
  onOpen: (media: MediaSummary) => void;
  picking: boolean;
  checked: boolean;
  disabled: boolean;
}) {
  const formatDate = useFormatDate();
  const title = mediaTitle(media);
  return (
    <UnstyledButton
      role="listitem"
      aria-label={title}
      aria-pressed={picking ? checked : undefined}
      className={classes.card}
      data-checked={checked || undefined}
      disabled={disabled}
      onClick={() => onOpen(media)}
    >
      <div className={classes.thumb}>
        <MediaThumb media={media} />
        {picking && (
          <Checkbox
            className={classes.tick}
            checked={checked || disabled}
            disabled={disabled}
            readOnly
            tabIndex={-1}
            aria-hidden
          />
        )}
      </div>
      <Text size="sm" truncate="end" title={title}>
        {title}
      </Text>
      <Text size="xs" c="dimmed" truncate="end">
        {formatDate(media.date) || " "}
      </Text>
    </UnstyledButton>
  );
});
