import {
  IconArrowDown,
  IconArrowUp,
  IconBook,
  IconMapPin,
  IconPhoto,
  IconSitemap,
  IconUsers,
  type Icon,
} from "@tabler/icons-react";

export type TreeNavKey =
  "family" | "ancestors" | "descendants" | "people" | "places" | "sources" | "media";

export interface TreeNavItem {
  key: TreeNavKey;
  path: string;
  icon: Icon;
  /** The step of the plan (docs/plan.md) that builds this view. */
  step: string;
}

/** Views that need an open tree. They get real pages in phase 1 steps 1.2–1.8. */
export const TREE_NAV_ITEMS: readonly TreeNavItem[] = [
  { key: "family", path: "/family", icon: IconSitemap, step: "1.7" },
  { key: "ancestors", path: "/ancestors", icon: IconArrowUp, step: "1.8" },
  { key: "descendants", path: "/descendants", icon: IconArrowDown, step: "1.8" },
  { key: "people", path: "/people", icon: IconUsers, step: "1.2" },
  { key: "places", path: "/places", icon: IconMapPin, step: "1.3" },
  { key: "sources", path: "/sources", icon: IconBook, step: "1.5" },
  { key: "media", path: "/media", icon: IconPhoto, step: "1.6" },
];
