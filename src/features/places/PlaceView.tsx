import { Alert, Anchor, Button, Center, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import { IconPencil } from "@tabler/icons-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Fragment, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage } from "../../api/errors";
import { placesApi, type PlaceEvent } from "../../api/places";
import { useFormatDate } from "../dates/dateFormat";
import { eventLabel } from "../people/eventText";
import { formatName, useNameFormat } from "../people/names";
import { useOpenTree } from "../trees/treeContext";
import type { PlaceIndex } from "./placeIndex";
import classes from "./PlaceView.module.css";

/** Height of an event with its two lines, in pixels. */
const ROW_HEIGHT = 52;

interface PlaceViewProps {
  /** The place shown, or null when the view is closed. */
  placeId: number | null;
  index: PlaceIndex;
  onEdit: (id: number) => void;
  onClose: () => void;
  returnFocus: boolean;
}

/** A place with the events in it and in the places inside it, read-only (spec 6.5). */
export function PlaceView({ placeId, index, onEdit, onClose, returnFocus }: PlaceViewProps) {
  const title = placeId === null ? undefined : index.byId.get(placeId)?.title;
  return (
    <Modal
      opened={placeId !== null}
      onClose={onClose}
      size="lg"
      title={title}
      returnFocus={returnFocus}
    >
      {placeId !== null && (
        <ViewBody key={placeId} placeId={placeId} index={index} onEdit={onEdit} />
      )}
    </Modal>
  );
}

function ViewBody({
  placeId,
  index,
  onEdit,
}: {
  placeId: number;
  index: PlaceIndex;
  onEdit: (id: number) => void;
}) {
  const { t } = useTranslation();
  const { revision } = useOpenTree();
  const [events, setEvents] = useState<PlaceEvent[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    placesApi
      .events(placeId)
      .then((loaded) => {
        if (cancelled) return;
        setEvents(loaded);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [placeId, revision]);

  if (error === null && !events) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  const place = index.byId.get(placeId)?.place;
  const summary = (all: readonly PlaceEvent[]) => {
    if (all.length === 0) return t("places.unused");
    const own = all.filter((event) => event.placeId === placeId).length;
    const inside = all.length - own;
    const count = t("places.events", { count: all.length });
    return inside > 0 ? t("places.eventsSummary", { events: count, own, inside }) : count;
  };
  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="nowrap">
        <div>
          {place && (
            <Text size="sm" c="dimmed">
              {t(`placeKinds.${place.kind}`)}
            </Text>
          )}
          {error === null && events && <Text size="sm">{summary(events)}</Text>}
        </div>
        <Button
          variant="default"
          leftSection={<IconPencil size={16} />}
          onClick={() => onEdit(placeId)}
        >
          {t("places.edit")}
        </Button>
      </Group>
      {error !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      )}
      {error === null && events && events.length > 0 && (
        <EventList
          events={events}
          placeId={placeId}
          index={index}
          label={t("places.eventsOf", { name: place?.name ?? "" })}
        />
      )}
    </Stack>
  );
}

/** Only the visible rows are in the page: a country can have thousands of events. */
function EventList({
  events,
  placeId,
  index,
  label,
}: {
  events: readonly PlaceEvent[];
  placeId: number;
  index: PlaceIndex;
  label: string;
}) {
  const { t } = useTranslation();
  const formatDate = useFormatDate();
  const nameFormat = useNameFormat();
  const scrollRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: events.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  return (
    <div ref={scrollRef} className={classes.scroller} data-virtual-scroll>
      <ul
        aria-label={label}
        className={classes.list}
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map((row) => {
          const event = events[row.index];
          if (!event) return null;
          const people = event.people.map(({ id, name }) => ({
            id,
            name: formatName(name, nameFormat) || t("people.unnamed"),
          }));
          const names = people.map(({ name }) => name).join(t("relatives.and"));
          const where = event.placeId === placeId ? undefined : index.byId.get(event.placeId);
          const details = [eventLabel(t, event), formatDate(event.date), where?.place.name]
            .filter(Boolean)
            .join(" · ");
          return (
            <li
              key={event.id}
              className={classes.row}
              style={{ height: ROW_HEIGHT, transform: `translateY(${row.start}px)` }}
              aria-setsize={events.length}
              aria-posinset={row.index + 1}
            >
              <Text size="sm" className={classes.names} title={names}>
                {people.length === 0
                  ? t("people.unnamed")
                  : people.map(({ id, name }, position) => (
                      <Fragment key={id}>
                        {position > 0 && <span>{t("relatives.and")}</span>}
                        <Anchor component={Link} to={`/people/${id}`} inherit truncate>
                          {name}
                        </Anchor>
                      </Fragment>
                    ))}
              </Text>
              <Text size="xs" c="dimmed" truncate title={details}>
                {details}
              </Text>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
