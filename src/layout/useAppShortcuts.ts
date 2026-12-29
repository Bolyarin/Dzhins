import { useHotkeys, type HotkeyItem } from "@mantine/hooks";
import { spotlight } from "@mantine/spotlight";
import { useLocation, useNavigate } from "react-router";
import { TREE_VIEW_ITEMS } from "./navItems";

/** By the place of the key, so the shortcuts work with a Cyrillic keyboard layout too. */
const PHYSICAL = { usePhysicalKeys: true };

let newPersonRequests = 0;

/** Each Ctrl+N is a new request, also when the people page is open already. */
function nextNewPersonRequest(): number {
  newPersonRequests += 1;
  return newPersonRequests;
}

/** True while a dialog has the focus: shortcuts then leave the page underneath alone. */
function inDialog(): boolean {
  return Boolean(document.activeElement?.closest('[role="dialog"]'));
}

/**
 * The keyboard shortcuts of the whole app (spec 10). They do not work while typing in a
 * field, except Ctrl+K. Ctrl+Z and Ctrl+Y are in HistoryButtons.
 */
export function useAppShortcuts({
  treeOpen,
  onExport,
}: {
  treeOpen: boolean;
  onExport: () => void;
}) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const whenFree = (action: () => void) => () => {
    if (!inDialog()) action();
  };
  const inTree = (action: () => void) => whenFree(() => treeOpen && action());

  // Ctrl+1 … Ctrl+9, then Ctrl+0 for the tenth.
  const views: HotkeyItem[] = TREE_VIEW_ITEMS.slice(0, 10).map((item, index) => [
    `mod+digit${(index + 1) % 10}`,
    inTree(() => void navigate(item.path)),
    PHYSICAL,
  ]);
  useHotkeys([
    ...views,
    [
      "mod+N",
      inTree(() => {
        // The list keeps its filter when it is open already.
        const to = pathname === "/people" ? pathname + search : "/people";
        void navigate(to, { state: { newPerson: nextNewPersonRequest() } });
      }),
      PHYSICAL,
    ],
    ["mod+E", inTree(onExport), PHYSICAL],
    ["mod+comma", whenFree(() => void navigate("/settings")), PHYSICAL],
  ]);
  // Search works from text fields too.
  useHotkeys([["mod+K", inTree(() => spotlight.open()), PHYSICAL]], [], true);
}
