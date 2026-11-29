import { MantineProvider, Popover, createTheme, mergeThemeOverrides } from "@mantine/core";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { colorSchemeManager, theme } from "../app/theme";
import { routes } from "../app/routes";

// jsdom has no layout, so every menu target looks off-screen and Mantine would hide the
// dropdown ("detached"). Tests keep dropdowns visible instead.
const testTheme = mergeThemeOverrides(
  theme,
  createTheme({
    components: { Popover: Popover.extend({ defaultProps: { hideDetached: false } }) },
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
