import {
  Alert,
  Badge,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Paper,
  Stack,
  Tabs,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { IconPlus, IconSearch } from "@tabler/icons-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";
import { errorMessage } from "../../api/errors";
import { sourcesApi, type RepositorySummary } from "../../api/sources";
import { compareText } from "../../lib/collation";
import { matchesKeys, queryKeys, searchKey } from "../../lib/search";
import { useOpenTree } from "../trees/treeContext";
import classes from "../places/PlacesPage.module.css";
import { RepositoryEditor } from "./RepositoryEditor";
import { SourceEditor } from "./SourceEditor";
import { findSources, useSourceIndex } from "./useSourceIndex";

type Tab = "sources" | "repositories";

/** The "Sources" view: sources and repositories, with search (spec 6.7). */
export function SourcesPage() {
  const { t } = useTranslation();
  const { tree, ready, revision } = useOpenTree();
  const { index: sources, error } = useSourceIndex();
  const [repositories, setRepositories] = useState<RepositorySummary[] | null>(null);
  const [repositoryError, setRepositoryError] = useState<unknown>(null);
  const [tab, setTab] = useState<Tab>("sources");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  // `?source=5` opens that source (links from the profiles lead here).
  const [params, setParams] = useSearchParams();
  const openSource = params.get("source");
  const [newSource, setNewSource] = useState(false);
  const [repositoryEditor, setRepositoryEditor] = useState<{ id: number | null } | null>(null);

  const path = tree?.path;
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    sourcesApi
      .listRepositories()
      .then((list) => {
        if (cancelled) return;
        setRepositories(list);
        setRepositoryError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setRepositoryError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  const repositoryNames = useMemo(
    () => new Map((repositories ?? []).map((repository) => [repository.id, repository.name])),
    [repositories],
  );
  const shownSources = useMemo(
    () => (sources ? findSources(sources, deferredQuery) : []),
    [sources, deferredQuery],
  );
  const shownRepositories = useMemo(() => {
    const keys = queryKeys(deferredQuery);
    return (repositories ?? [])
      .filter(
        (repository) =>
          keys.length === 0 ||
          matchesKeys(searchKey(`${repository.name} ${repository.address}`), keys),
      )
      .sort((a, b) => compareText(a.name, b.name));
  }, [repositories, deferredQuery]);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  const loadError = error ?? repositoryError;
  const loading = !sources || !repositories;
  const filtering = queryKeys(query).length > 0;
  const list = tab === "sources" ? shownSources : shownRepositories;

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="nowrap">
        <Title order={2}>{t("sources.title")}</Title>
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={() =>
            tab === "sources" ? setNewSource(true) : setRepositoryEditor({ id: null })
          }
        >
          {tab === "sources" ? t("sources.add") : t("repositories.add")}
        </Button>
      </Group>

      <Tabs value={tab} onChange={(value) => setTab((value as Tab | null) ?? "sources")}>
        <Tabs.List>
          <Tabs.Tab value="sources">
            {t("sources.tab")}
            {sources && ` (${sources.items.length})`}
          </Tabs.Tab>
          <Tabs.Tab value="repositories">
            {t("repositories.tab")}
            {repositories && ` (${repositories.length})`}
          </Tabs.Tab>
        </Tabs.List>
      </Tabs>

      <TextInput
        aria-label={t("sources.search")}
        placeholder={
          tab === "sources" ? t("sources.searchPlaceholder") : t("repositories.searchPlaceholder")
        }
        leftSection={<IconSearch size={16} />}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        rightSection={
          query && <CloseButton aria-label={t("people.clearSearch")} onClick={() => setQuery("")} />
        }
        maw={480}
      />

      {loadError !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, loadError)}
        </Alert>
      )}

      {loading ? (
        loadError === null && (
          <Center h={200}>
            <Loader />
          </Center>
        )
      ) : list.length === 0 ? (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            {filtering
              ? t("people.noResults", { query: query.trim() })
              : tab === "sources"
                ? t("sources.empty")
                : t("repositories.empty")}
          </Text>
        </Paper>
      ) : (
        <Paper withBorder p="xs">
          {tab === "sources" ? (
            <ul aria-label={t("sources.tab")} style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {shownSources.map(({ source }) => (
                <li key={source.id}>
                  <Group gap="sm" wrap="nowrap" className={classes.row} pl="xs">
                    <UnstyledButton
                      className={classes.name}
                      onClick={() => setParams({ source: String(source.id) })}
                    >
                      <Text size="sm" truncate>
                        {source.title}
                      </Text>
                    </UnstyledButton>
                    <Text size="xs" c="dimmed" truncate maw={260}>
                      {[
                        source.author,
                        source.repositoryId ? repositoryNames.get(source.repositoryId) : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {source.citationCount > 0 && (
                      <Badge variant="light" size="sm">
                        {t("sources.citations", { count: source.citationCount })}
                      </Badge>
                    )}
                  </Group>
                </li>
              ))}
            </ul>
          ) : (
            <ul
              aria-label={t("repositories.tab")}
              style={{ listStyle: "none", margin: 0, padding: 0 }}
            >
              {shownRepositories.map((repository) => (
                <li key={repository.id}>
                  <Group gap="sm" wrap="nowrap" className={classes.row} pl="xs">
                    <UnstyledButton
                      className={classes.name}
                      onClick={() => setRepositoryEditor({ id: repository.id })}
                    >
                      <Text size="sm" truncate>
                        {repository.name}
                      </Text>
                    </UnstyledButton>
                    <Text size="xs" c="dimmed" truncate maw={260}>
                      {repository.address}
                    </Text>
                    {repository.sourceCount > 0 && (
                      <Badge variant="light" size="sm">
                        {t("repositories.sourceCount", { count: repository.sourceCount })}
                      </Badge>
                    )}
                  </Group>
                </li>
              ))}
            </ul>
          )}
        </Paper>
      )}

      {repositories && (
        <SourceEditor
          opened={newSource || openSource !== null}
          sourceId={openSource === null ? null : Number(openSource)}
          repositories={repositories}
          onClose={() => {
            setNewSource(false);
            if (openSource !== null) setParams({});
          }}
        />
      )}
      {sources && (
        <RepositoryEditor
          opened={repositoryEditor !== null}
          repositoryId={repositoryEditor?.id ?? null}
          sources={sources}
          onClose={() => setRepositoryEditor(null)}
        />
      )}
    </Stack>
  );
}
