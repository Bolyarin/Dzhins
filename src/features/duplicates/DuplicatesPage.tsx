import {
  Alert,
  Anchor,
  Badge,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  Modal,
  Paper,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useLocation } from "react-router";
import {
  DUPLICATE_KINDS,
  duplicatesApi,
  type DuplicateKind,
  type DuplicatePair,
} from "../../api/duplicates";
import { errorMessage } from "../../api/errors";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { usePlaceIndex } from "../places/usePlaceIndex";
import { useSourceIndex } from "../sources/useSourceIndex";
import { useOpenTree } from "../trees/treeContext";
import { addedRecords, isBetween } from "./addedRecords";
import { MergeForm } from "./MergeForms";

/** How many pairs are shown at first, and how many more with each "show more". */
const PAGE = 50;

/** What a record of a pair shows. */
interface RecordView {
  title: string;
  link: string;
  details: string[];
}

/** Likely duplicates and merging them (spec 7.2). */
export function DuplicatesPage() {
  const { t } = useTranslation();
  const { tree, ready, revision, changed } = useOpenTree();
  const [kind, setKind] = useState<DuplicateKind>("person");
  const [pairs, setPairs] = useState<{ kind: DuplicateKind; list: DuplicatePair[] } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [merging, setMerging] = useState<DuplicatePair | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const location = useLocation();
  // The visit on which the user asked for all pairs; the next add starts filtered again.
  const [allOn, setAllOn] = useState<string | null>(null);
  const people = usePeopleIndex();
  const { index: places } = usePlaceIndex();
  const { index: sources } = useSourceIndex();

  const path = tree?.path;
  const added = path ? addedRecords(location.state, path) : null;
  // The visit whose tab is chosen: by the search below or by the user.
  const [tabChosen, setTabChosen] = useState<string | null>(null);
  const choosing = added !== null && tabChosen !== location.key;
  useEffect(() => {
    if (!choosing || !path) return;
    let cancelled = false;
    // After an add the first tab with pairs is shown, not an empty one (spec 7.2).
    const choose = async () => {
      const last = addedRecords(location.state, path);
      for (const of of DUPLICATE_KINDS) {
        const list = await duplicatesApi.list(of);
        if (cancelled) return;
        if (last && list.some((pair) => isBetween(last, of, pair))) {
          setKind(of);
          setPairs({ kind: of, list });
          setLimit(PAGE);
          break;
        }
      }
      setTabChosen(location.key);
    };
    choose().catch(() => {
      // The tab then loads by itself and shows the error, if there still is one.
      if (!cancelled) setTabChosen(location.key);
    });
    return () => {
      cancelled = true;
    };
  }, [choosing, path, location.key, location.state]);

  useEffect(() => {
    if (!path || choosing) return;
    let cancelled = false;
    duplicatesApi
      .list(kind)
      .then((list) => {
        if (cancelled) return;
        setPairs({ kind, list });
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision, kind, choosing]);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  const view = (id: number): RecordView | null => {
    switch (kind) {
      case "person": {
        const option = people?.byId.get(id);
        if (!option) return null;
        const details = [option.years, option.person.birth?.place ?? ""];
        return { title: option.name, link: `/people/${id}`, details };
      }
      case "place": {
        const item = places?.byId.get(id);
        if (!item) return null;
        return {
          title: item.title,
          link: `/places?place=${id}`,
          details: [
            t(`placeKinds.${item.place.kind}`),
            t("places.events", { count: item.place.eventCount }),
          ],
        };
      }
      case "source": {
        const item = sources?.byId.get(id);
        if (!item) return null;
        const { source } = item;
        return {
          title: source.title,
          link: `/sources?source=${id}`,
          details: [
            source.author,
            source.publication,
            t("sources.citations", { count: source.citationCount }),
          ],
        };
      }
    }
  };

  const between = added !== null && allOn !== location.key;
  const loaded = !choosing && pairs?.kind === kind ? pairs.list : null;
  const shown = between ? (loaded?.filter((pair) => isBetween(added, kind, pair)) ?? null) : loaded;
  const notDuplicates = async (pair: DuplicatePair) => {
    try {
      changed(await duplicatesApi.markNotDuplicates(kind, pair.first, pair.second));
    } catch (err) {
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 });
    }
  };

  const record = (id: number): ReactNode => {
    const shownRecord = view(id);
    if (!shownRecord) return <Loader size="xs" />;
    return (
      <Stack gap={2}>
        <Anchor component={Link} to={shownRecord.link} fw={500}>
          {shownRecord.title}
        </Anchor>
        {shownRecord.details
          .filter((detail) => detail.trim() !== "")
          .map((detail, index) => (
            <Text key={index} size="sm" c="dimmed">
              {detail}
            </Text>
          ))}
      </Stack>
    );
  };

  return (
    <Stack gap="md" maw={960}>
      <Group gap="sm">
        <Title order={2}>{t("duplicates.title")}</Title>
        {shown && (
          <Badge variant="light" size="lg" color={shown.length > 0 ? "orange" : "green"}>
            {t("duplicates.count", { count: shown.length })}
          </Badge>
        )}
      </Group>

      <Tabs
        value={kind}
        onChange={(value) => {
          if (!value) return;
          setKind(value as DuplicateKind);
          setTabChosen(location.key);
          setLimit(PAGE);
        }}
      >
        <Tabs.List>
          {DUPLICATE_KINDS.map((of) => (
            <Tabs.Tab key={of} value={of}>
              {t(`duplicates.kinds.${of}`)}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>

      {added && (
        <Checkbox
          label={t("duplicates.between")}
          checked={between}
          onChange={(event) => {
            setAllOn(event.currentTarget.checked ? null : location.key);
            setLimit(PAGE);
          }}
        />
      )}

      {error !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      )}

      {!shown ? (
        error === null && (
          <Center h={120}>
            <Loader />
          </Center>
        )
      ) : shown.length === 0 ? (
        <Text c="dimmed">{t(between ? "duplicates.noneBetween" : "duplicates.none")}</Text>
      ) : (
        shown.slice(0, limit).map((pair) => (
          <Paper
            key={`${pair.first}-${pair.second}`}
            withBorder
            p="md"
            component="section"
            aria-label={t("duplicates.pair", {
              first: view(pair.first)?.title ?? "",
              second: view(pair.second)?.title ?? "",
            })}
          >
            <SimpleGrid cols={2} spacing="lg">
              {record(pair.first)}
              {record(pair.second)}
            </SimpleGrid>
            <Group justify="flex-end" mt="sm" gap="xs">
              <Button variant="default" size="xs" onClick={() => void notDuplicates(pair)}>
                {t("duplicates.notDuplicates")}
              </Button>
              <Button size="xs" color="orange" onClick={() => setMerging(pair)}>
                {t("duplicates.merge")}
              </Button>
            </Group>
          </Paper>
        ))
      )}

      {shown && shown.length > limit && (
        <Group justify="center">
          <Button variant="subtle" onClick={() => setLimit(limit + PAGE)}>
            {t("duplicates.more", { count: shown.length - limit })}
          </Button>
        </Group>
      )}

      <Modal
        opened={merging !== null}
        onClose={() => setMerging(null)}
        title={t("duplicates.mergeTitle")}
        size="lg"
      >
        {merging && (
          <MergeForm
            key={`${kind}-${merging.first}-${merging.second}`}
            kind={kind}
            pair={merging}
            onDone={() => setMerging(null)}
          />
        )}
      </Modal>
    </Stack>
  );
}
