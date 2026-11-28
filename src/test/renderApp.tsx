import { MantineProvider } from "@mantine/core";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { colorSchemeManager, theme } from "../app/theme";
import { routes } from "../app/routes";

/** Renders the whole app (providers + routes) starting at the given path. */
export function renderApp(path = "/") {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <MantineProvider
      theme={theme}
      defaultColorScheme="light"
      colorSchemeManager={colorSchemeManager}
    >
      <RouterProvider router={router} />
    </MantineProvider>,
  );
}
