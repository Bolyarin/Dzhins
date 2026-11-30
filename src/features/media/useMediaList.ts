import { useEffect, useMemo, useState } from "react";
import { mediaApi, type MediaOwner, type MediaSummary } from "../../api/media";
import { useOpenTree } from "../trees/treeContext";
import { buildMediaItems, type MediaItem } from "./mediaIndex";

/** All media of the open tree, reloaded after every change. */
export function useMediaList(enabled = true): { items: MediaItem[] | null; error: unknown } {
  const { tree, revision } = useOpenTree();
  const path = tree?.path;
  const [state, setState] = useState<{ list: MediaSummary[] | null; error: unknown }>({
    list: null,
    error: null,
  });

  useEffect(() => {
    if (!path || !enabled) return;
    let cancelled = false;
    mediaApi
      .list()
      .then((list) => {
        if (!cancelled) setState({ list, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState((current) => ({ ...current, error }));
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision, enabled]);

  const items = useMemo(() => state.list && buildMediaItems(state.list), [state.list]);
  return { items, error: state.error };
}

/** The media of some records (one list per owner), reloaded after every change. */
export function useOwnerMedia(owners: readonly MediaOwner[]): MediaSummary[][] | null {
  const { tree, revision } = useOpenTree();
  const path = tree?.path;
  const key = JSON.stringify(owners);
  const [lists, setLists] = useState<{ key: string; media: MediaSummary[][] } | null>(null);

  useEffect(() => {
    if (!path || key === "[]") return;
    let cancelled = false;
    mediaApi
      .ofOwners(JSON.parse(key) as MediaOwner[])
      .then((media) => {
        if (!cancelled) setLists({ key, media });
      })
      // A missing media row is not worth an error message.
      .catch((error: unknown) => console.warn("Could not load media", error));
    return () => {
      cancelled = true;
    };
  }, [path, revision, key]);

  return lists && lists.key === key ? lists.media : null;
}
