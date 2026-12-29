import { MantineProvider, Popover, Tooltip, createTheme, mergeThemeOverrides } from "@mantine/core";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { colorSchemeManager, theme } from "../app/theme";
import { routes } from "../app/routes";

// jsdom has no layout, so every menu or tooltip target looks off-screen and Mantine would
// hide the dropdown or the tooltip ("detached"). Tests keep them visible instead.
const testTheme = mergeThemeOverrides(
  theme,
  createTheme({
    components: {
      Popover: Popover.extend({ defaultProps: { hideDetached: false } }),
      Tooltip: Tooltip.extend({ defaultProps: { hideDetached: false } }),
    },
  }),
);

/** Renders the whole app (providers + routes) starting at the given path. */
export function renderApp(path = "/") {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <MantineProvider
      theme={testTheme}
      defaultColorScheme="light"
      colorSchemeManager={colorSchemeManager}
    >
      <RouterProvider router={router} />
    </MantineProvider>,
  );
}
