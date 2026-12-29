import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronDown, IconChevronRight, IconPlus, IconSearch } from "@tabler/icons-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";
import { errorMessage } from "../../api/errors";
import { queryKeys } from "../../lib/search";
import { useOpenTree } from "../trees/treeContext";
import { PlaceEditor } from "./PlaceEditor";
import { findPlaces, type PlaceIndex, type PlaceItem } from "./placeIndex";
import classes from "./PlacesPage.module.css";
import { PlaceView } from "./PlaceView";
import { usePlaceIndex } from "./usePlaceIndex";

/** The "Places" view: the hierarchy of places, with search (spec 6.5). */
export function PlacesPage() {
  const { t } = useTranslation();
  const { tree, ready } = useOpenTree();
  const { index, error } = usePlaceIndex();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  // Top-level places start open, the rest closed; the two buttons open or close all of them.
  const [levels, setLevels] = useState<"top" | "all" | "none">("top");
  // The places flipped by a click since then.
  const [toggled, setToggled] = useState<ReadonlySet<number>>(new Set());
  // The place whose events are shown.
  const [viewed, setViewed] = useState<number | null>(null);
  const [editor, setEditor] = useState<{ placeId: number | null } | null>(null);
  // `?place=5` opens that place (links from other views lead here).
  const [params, setParams] = useSearchParams();
  const linked = params.get("place");

  const found = useMemo(
    () => (index && queryKeys(deferredQuery).length ? findPlaces(index, deferredQuery) : null),
    [index, deferredQuery],
  );

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  const startsOpen = (item: PlaceItem) =>
    levels === "top" ? item.place.parentId === null : levels === "all";
  const isOpen = (item: PlaceItem) => startsOpen(item) !== toggled.has(item.place.id);
  const setAll = (next: "all" | "none") => {
    setLevels(next);
    setToggled(new Set());
  };
  const toggle = (id: number) =>
    setToggled((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const closeView = () => {
    setViewed(null);
    if (linked !== null) setParams({});
  };
  const total = index?.items.length ?? 0;

  return (
    <Stack
      gap="md"
      h="calc(100dvh - var(--app-shell-header-height, 56px) - 2 * var(--mantine-spacing-lg))"
    >
      <Group justify="space-between" wrap="nowrap">
        <Group gap="sm" wrap="nowrap">
          <Title order={2}>{t("places.title")}</Title>
          {index && (
            <Badge variant="light" size="lg" aria-live="polite">
              {found
                ? t("people.shownOf", { shown: found.length, total })
                : t("places.count", { count: total })}
            </Badge>
          )}
        </Group>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setEditor({ placeId: null })}>
          {t("places.add")}
        </Button>
      </Group>

      <Group gap="sm">
        <TextInput
          aria-label={t("places.search")}
          placeholder={t("places.searchPlaceholder")}
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          rightSection={
            query && (
              <CloseButton aria-label={t("people.clearSearch")} onClick={() => setQuery("")} />
            )
          }
          flex={1}
          miw={240}
          maw={480}
        />
        {total > 0 && (
          // The search results are a flat list, with nothing to open.
          <Group gap="xs" wrap="nowrap">
            <Button variant="default" disabled={found !== null} onClick={() => setAll("all")}>
              {t("places.expandAll")}
            </Button>
            <Button variant="default" disabled={found !== null} onClick={() => setAll("none")}>
              {t("places.collapseAll")}
            </Button>
          </Group>
        )}
      </Group>

      {error !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      )}

      {index === null ? (
        error === null && (
          <Center h={200}>
            <Loader />
          </Center>
        )
      ) : total === 0 ? (
        <Paper withBorder p="xl">
          <Stack align="center" gap="sm">
            <Text c="dimmed">{t("places.empty")}</Text>
            <Button variant="light" onClick={() => setEditor({ placeId: null })}>
              {t("places.addFirst")}
            </Button>
          </Stack>
        </Paper>
      ) : found?.length === 0 ? (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            {t("people.noResults", { query: query.trim() })}
          </Text>
        </Paper>
      ) : (
        <Paper withBorder p="xs" className={classes.list}>
          {found ? (
            <ul
              aria-label={t("places.results")}
              style={{ listStyle: "none", margin: 0, padding: 0 }}
            >
              {found.map((item) => (
                <li key={item.place.id}>
                  <PlaceRow item={item} title={item.title} onOpen={setViewed} />
                </li>
              ))}
            </ul>
          ) : (
            <PlaceLevel
              parentId={null}
              depth={0}
              index={index}
              isOpen={isOpen}
              onToggle={toggle}
              onOpen={setViewed}
            />
          )}
        </Paper>
      )}

      {index && (
        <>
          <PlaceEditor
            opened={editor !== null}
            placeId={editor?.placeId ?? null}
            index={index}
            onClose={() => setEditor(null)}
          />
          {/* While the form that replaced the view is open, the focus stays in the form; after it
              the view gives it back to the place in the list. The view is second, so that a form
              opened by "Add place" gives the focus back first. */}
          <PlaceView
            placeId={linked !== null ? Number(linked) : viewed}
            index={index}
            onEdit={(placeId) => {
              closeView();
              setEditor({ placeId });
            }}
            onClose={closeView}
            returnFocus={editor === null}
          />
        </>
      )}
    </Stack>
  );
}

interface LevelProps {
  parentId: number | null;
  depth: number;
  index: PlaceIndex;
  isOpen: (item: PlaceItem) => boolean;
  onToggle: (id: number) => void;
  onOpen: (id: number) => void;
}

/** The places inside one place, each with its own places below it when open. */
function PlaceLevel({ parentId, depth, index, isOpen, onToggle, onOpen }: LevelProps) {
  const { t } = useTranslation();
  const items = index.children.get(parentId) ?? [];
  return (
    <ul
      role={depth === 0 ? "tree" : "group"}
      aria-label={depth === 0 ? t("places.title") : undefined}
      style={{ listStyle: "none", margin: 0, padding: 0 }}
    >
      {items.map((item) => {
        const hasChildren = index.children.has(item.place.id);
        const open = hasChildren && isOpen(item);
        return (
          <li
            key={item.place.id}
            role="treeitem"
            aria-expanded={hasChildren ? open : undefined}
            aria-label={item.place.name}
          >
            <PlaceRow
              item={item}
              title={item.place.name}
              depth={depth}
              toggle={hasChildren ? { open, onToggle: () => onToggle(item.place.id) } : undefined}
              onOpen={onOpen}
            />
            {open && (
              <PlaceLevel
                parentId={item.place.id}
                depth={depth + 1}
                index={index}
                isOpen={isOpen}
                onToggle={onToggle}
                onOpen={onOpen}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface PlaceRowProps {
  item: PlaceItem;
  /** The name shown: the place's own name in the tree, the full name in search results. */
  title: string;
  depth?: number;
  toggle?: { open: boolean; onToggle: () => void };
  onOpen: (id: number) => void;
}

function PlaceRow({ item, title, depth = 0, toggle, onOpen }: PlaceRowProps) {
  const { t } = useTranslation();
  const { place } = item;
  // A closed place also counts the events of the places hidden inside it.
  const closed = toggle !== undefined && !toggle.open;
  const events = closed ? item.totalEvents : place.eventCount;
  return (
    <Group gap={4} wrap="nowrap" className={classes.row} pl={depth * 24}>
      {toggle ? (
        <ActionIcon
          variant="subtle"
          color="gray"
          size="md"
          aria-label={t(toggle.open ? "places.collapse" : "places.expand", { name: place.name })}
          onClick={toggle.onToggle}
        >
          {toggle.open ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
        </ActionIcon>
      ) : (
        <span className={classes.spacer} />
      )}
      <UnstyledButton className={classes.name} onClick={() => onOpen(place.id)}>
        <Text size="sm" truncate>
          {title}
        </Text>
      </UnstyledButton>
      <Text size="xs" c="dimmed">
        {t(`placeKinds.${place.kind}`)}
      </Text>
      {events > 0 && (
        <Tooltip
          label={t("places.eventsInside", {
            own: place.eventCount,
            inside: events - place.eventCount,
          })}
          disabled={!closed}
        >
          <Badge variant="light" size="sm">
            {t("places.events", { count: events })}
          </Badge>
        </Tooltip>
      )}
    </Group>
  );
}
