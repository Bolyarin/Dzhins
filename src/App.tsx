import { MantineProvider } from "@mantine/core";
import { createHashRouter, RouterProvider } from "react-router";
import { colorSchemeManager, theme } from "./app/theme";
import { routes } from "./app/routes";

const router = createHashRouter(routes);

export function App() {
  return (
    <MantineProvider
      theme={theme}
      defaultColorScheme="auto"
      colorSchemeManager={colorSchemeManager}
    >
      <RouterProvider router={router} />
    </MantineProvider>
  );
}
