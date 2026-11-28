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
}

/** Views that need an open tree. They get real pages in phase 1 steps 1.2–1.8. */
export const TREE_NAV_ITEMS: readonly TreeNavItem[] = [
  { key: "family", path: "/family", icon: IconSitemap },
  { key: "ancestors", path: "/ancestors", icon: IconArrowUp },
  { key: "descendants", path: "/descendants", icon: IconArrowDown },
  { key: "people", path: "/people", icon: IconUsers },
  { key: "places", path: "/places", icon: IconMapPin },
  { key: "sources", path: "/sources", icon: IconBook },
  { key: "media", path: "/media", icon: IconPhoto },
];
