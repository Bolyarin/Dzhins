import { Navigate, type RouteObject } from "react-router";
import { AppLayout } from "../layout/AppLayout";
import { TREE_NAV_ITEMS } from "../layout/navItems";
import { FamilyViewPage } from "../features/family/FamilyViewPage";
import { HomePage } from "../features/home/HomePage";
import { MediaPage } from "../features/media/MediaPage";
import { PeoplePage } from "../features/people/PeoplePage";
import { PlacesPage } from "../features/places/PlacesPage";
import { ProfilePage } from "../features/people/ProfilePage";
import { SourcesPage } from "../features/sources/SourcesPage";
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
      { path: "people", element: <PeoplePage /> },
      { path: "people/:id", element: <ProfilePage /> },
      { path: "places", element: <PlacesPage /> },
      { path: "sources", element: <SourcesPage /> },
      { path: "media", element: <MediaPage /> },
      { path: "family", element: <FamilyViewPage /> },
      { path: "family/:id", element: <FamilyViewPage /> },
      ...TREE_NAV_ITEMS.filter(
        (item) => !["family", "people", "places", "sources", "media"].includes(item.key),
      ).map((item) => ({
        path: item.path.slice(1),
        element: <TreeViewPage item={item} />,
      })),
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
];
