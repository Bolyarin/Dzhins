import { Navigate, type RouteObject } from "react-router";
import { AppLayout } from "../layout/AppLayout";
import { ChartPage } from "../features/charts/ChartPage";
import { ChecksPage } from "../features/checks/ChecksPage";
import { CalendarPage } from "../features/calendar/CalendarPage";
import { DuplicatesPage } from "../features/duplicates/DuplicatesPage";
import { RelationshipPage } from "../features/relationship/RelationshipPage";
import { ReportsPage } from "../features/reports/ReportsPage";
import { StatisticsPage } from "../features/statistics/StatisticsPage";
import { TasksPage } from "../features/tasks/TasksPage";
import { TimelinePage } from "../features/timeline/TimelinePage";
import { FamilyViewPage } from "../features/family/FamilyViewPage";
import { HomePage } from "../features/home/HomePage";
import { MediaPage } from "../features/media/MediaPage";
import { PeoplePage } from "../features/people/PeoplePage";
import { PlacesPage } from "../features/places/PlacesPage";
import { ProfilePage } from "../features/people/ProfilePage";
import { SelectionProvider } from "../features/selection/SelectionProvider";
import { SourcesPage } from "../features/sources/SourcesPage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { TreeProvider } from "../features/trees/TreeProvider";
import { TreeSettingsPage } from "../features/trees/TreeSettingsPage";

export const routes: RouteObject[] = [
  {
    path: "/",
    element: (
      <TreeProvider>
        <SelectionProvider>
          <AppLayout />
        </SelectionProvider>
      </TreeProvider>
    ),
    children: [
      { index: true, element: <HomePage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "tree-settings", element: <TreeSettingsPage /> },
      { path: "people", element: <PeoplePage /> },
      { path: "people/:id", element: <ProfilePage /> },
      { path: "places", element: <PlacesPage /> },
      { path: "sources", element: <SourcesPage /> },
      { path: "media", element: <MediaPage /> },
      { path: "calendar", element: <CalendarPage /> },
      { path: "statistics", element: <StatisticsPage /> },
      { path: "checks", element: <ChecksPage /> },
      { path: "duplicates", element: <DuplicatesPage /> },
      { path: "relationship", element: <RelationshipPage /> },
      { path: "reports", element: <ReportsPage /> },
      { path: "tasks", element: <TasksPage /> },
      { path: "family", element: <FamilyViewPage /> },
      { path: "family/:id", element: <FamilyViewPage /> },
      { path: "ancestors", element: <ChartPage kind="ancestors" /> },
      { path: "ancestors/:id", element: <ChartPage kind="ancestors" /> },
      { path: "descendants", element: <ChartPage kind="descendants" /> },
      { path: "descendants/:id", element: <ChartPage kind="descendants" /> },
      { path: "hourglass", element: <ChartPage kind="hourglass" /> },
      { path: "hourglass/:id", element: <ChartPage kind="hourglass" /> },
      { path: "fan", element: <ChartPage kind="fan" /> },
      { path: "fan/:id", element: <ChartPage kind="fan" /> },
      { path: "whole", element: <ChartPage kind="whole" /> },
      { path: "whole/:id", element: <ChartPage kind="whole" /> },
      { path: "timeline", element: <TimelinePage /> },
      { path: "timeline/:id", element: <TimelinePage /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
];
