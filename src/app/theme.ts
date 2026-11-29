import { createTheme, localStorageColorSchemeManager } from "@mantine/core";

export const theme = createTheme({
  primaryColor: "teal",
  defaultRadius: "md",
  fontFamily: '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif',
});

/** Remembers the chosen colour scheme (system / light / dark) between runs. */
export const colorSchemeManager = localStorageColorSchemeManager({ key: "dzhins.color-scheme" });
