import {
  IconAdjustments,
  IconArrowDown,
  IconArrowUp,
  IconAffiliate,
  IconBook,
  IconCalendar,
  IconChartBar,
  IconCopy,
  IconChecklist,
  IconListCheck,
  IconChartArcs,
  IconHourglassHigh,
  IconTimeline,
  IconTopologyStar3,
  IconMapPin,
  IconPhoto,
  IconReport,
  IconSitemap,
  IconUsers,
  type Icon,
} from "@tabler/icons-react";

export type TreeNavKey =
  | "family"
  | "ancestors"
  | "descendants"
  | "hourglass"
  | "fan"
  | "whole"
  | "timeline"
  | "people"
  | "places"
  | "sources"
  | "media"
  | "calendar"
  | "statistics"
  | "checks"
  | "duplicates"
  | "relationship"
  | "reports"
  | "tasks"
  | "treeSettings";

export interface TreeNavItem {
  key: TreeNavKey;
  path: string;
  icon: Icon;
  /** The step of the plan (docs/plan.md) that builds this view. */
  step: string;
  /** A tool (spec 7), not a view of the tree. */
  tool?: true;
}

/** Views that need an open tree. They get real pages in phase 1 steps 1.2–1.8. */
export const TREE_NAV_ITEMS: readonly TreeNavItem[] = [
  { key: "family", path: "/family", icon: IconSitemap, step: "1.7" },
  { key: "ancestors", path: "/ancestors", icon: IconArrowUp, step: "1.8" },
  { key: "descendants", path: "/descendants", icon: IconArrowDown, step: "1.8" },
  { key: "hourglass", path: "/hourglass", icon: IconHourglassHigh, step: "2.1" },
  { key: "fan", path: "/fan", icon: IconChartArcs, step: "2.1" },
  { key: "whole", path: "/whole", icon: IconTopologyStar3, step: "2.2" },
  { key: "timeline", path: "/timeline", icon: IconTimeline, step: "2.3" },
  { key: "people", path: "/people", icon: IconUsers, step: "1.2" },
  { key: "places", path: "/places", icon: IconMapPin, step: "1.3" },
  { key: "sources", path: "/sources", icon: IconBook, step: "1.5" },
  { key: "media", path: "/media", icon: IconPhoto, step: "1.6" },
  { key: "calendar", path: "/calendar", icon: IconCalendar, step: "3.1" },
  { key: "statistics", path: "/statistics", icon: IconChartBar, step: "3.2" },
  { key: "checks", path: "/checks", icon: IconListCheck, step: "2.6", tool: true },
  { key: "duplicates", path: "/duplicates", icon: IconCopy, step: "2.7", tool: true },
  { key: "relationship", path: "/relationship", icon: IconAffiliate, step: "2.8", tool: true },
  { key: "reports", path: "/reports", icon: IconReport, step: "3.3", tool: true },
  { key: "tasks", path: "/tasks", icon: IconChecklist, step: "3.5", tool: true },
  { key: "treeSettings", path: "/tree-settings", icon: IconAdjustments, step: "1.12" },
];

/** The views of the tree; Ctrl+1 … Ctrl+9 and Ctrl+0 open the first ten (spec 10). */
export const TREE_VIEW_ITEMS = TREE_NAV_ITEMS.filter(
  (item) => item.key !== "treeSettings" && !item.tool,
);
