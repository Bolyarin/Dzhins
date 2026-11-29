import { Navigate, type RouteObject } from "react-router";
import { AppLayout } from "../layout/AppLayout";
import { TREE_NAV_ITEMS } from "../layout/navItems";
import { HomePage } from "../features/home/HomePage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { TreeProvider } from "../features/trees/TreeProvider";
import { TreeViewPage } from "../features/trees/TreeViewPage";

export const routes: RouteObject[] = [
  {
    path: "/",
    element: (
      <TreeProvider>
        <AppLayout />
      </TreeProvider>
    ),
    children: [
      { index: true, element: <HomePage /> },
      { path: "settings", element: <SettingsPage /> },
      ...TREE_NAV_ITEMS.map((item) => ({
        path: item.path.slice(1),
        element: <TreeViewPage item={item} />,
      })),
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
];
