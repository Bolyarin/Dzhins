import { useEffect, useState } from "react";
import { placesApi } from "../../api/places";
import { useOpenTree } from "../trees/treeContext";
import { buildPlaceIndex, type PlaceIndex } from "./placeIndex";

/** All places of the open tree, reloaded after every change. */
export function usePlaceIndex(): { index: PlaceIndex | null; error: unknown } {
  const { tree, revision } = useOpenTree();
  const path = tree?.path;
  const [state, setState] = useState<{ index: PlaceIndex | null; error: unknown }>({
    index: null,
    error: null,
  });

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    placesApi
      .list()
      .then((places) => {
        if (!cancelled) setState({ index: buildPlaceIndex(places), error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState((current) => ({ ...current, error }));
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  return state;
}
