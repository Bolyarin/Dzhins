import { Button } from "@mantine/core";
import { Spotlight, spotlight } from "@mantine/spotlight";
import { IconSearch } from "@tabler/icons-react";
import { useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { matchesKeys, queryKeys } from "../../lib/search";
import { useShowInTree } from "../family/showPerson";
import { usePeopleIndex } from "../people/usePeopleIndex";

/** Most people shown at once. */
const MAX_RESULTS = 20;

/**
 * Quick search of people (spec 7): Ctrl+K or the field in the top bar, all names,
 * Latin ↔ Cyrillic; Enter or a click opens the profile, Shift+Enter or "In tree" shows
 * the person in the open view or in the whole tree. The people are loaded only while it
 * is open.
 */
export function QuickSearch() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const showInTree = useShowInTree();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const people = usePeopleIndex(open);

  const actions = useMemo(() => {
    if (!people) return [];
    const keys = queryKeys(query);
    const found = keys.length
      ? people.options.filter((option) => matchesKeys(option.searchKey, keys))
      : people.options;
    return found.slice(0, MAX_RESULTS).map((option) => ({
      id: String(option.person.id),
      label: option.name,
      description: option.years || undefined,
      // Not a button: it has one inside.
      component: "div" as const,
      dimmedSections: false,
      onClick: () => void navigate(`/people/${option.person.id}`),
      rightSection: (
        <Button
          component="span"
          role="button"
          size="compact-xs"
          variant="default"
          data-in-tree
          aria-label={t("search.inTreeOf", { name: option.name })}
          title={t("search.inTreeHint")}
          onClick={(event) => {
            event.stopPropagation();
            spotlight.close();
            showInTree(option.person.id);
          }}
        >
          {t("search.inTree")}
        </Button>
      ),
    }));
  }, [people, query, navigate, showInTree, t]);

  /** Before the spotlight's own Enter, which would open the profile. */
  const shiftEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || !event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget
      .closest('[role="dialog"]')
      ?.querySelector<HTMLElement>("[data-action][data-selected] [data-in-tree]")
      ?.click();
  };

  return (
    <Spotlight
      actions={actions}
      query={query}
      onQueryChange={setQuery}
      // The actions are already the matches (Latin ↔ Cyrillic), so no second filter.
      filter={(_, found) => found}
      // Ctrl+K is in useAppShortcuts, by the place of the key (Cyrillic layouts too).
      shortcut={null}
      onSpotlightOpen={() => setOpen(true)}
      onSpotlightClose={() => setOpen(false)}
      nothingFound={people ? t("search.nothingFound") : t("search.loading")}
      searchProps={{
        leftSection: <IconSearch size={18} />,
        placeholder: t("search.placeholder"),
        "aria-label": t("search.placeholder"),
        onKeyDownCapture: shiftEnter,
      }}
      scrollable
      maxHeight={420}
    />
  );
}
