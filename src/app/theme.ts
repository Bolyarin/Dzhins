import { createTheme, localStorageColorSchemeManager } from "@mantine/core";

export const theme = createTheme({
  primaryColor: "teal",
  defaultRadius: "md",
  fontFamily: '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif',
});

/**
 * The background of the "Център" badge: a darker step of the primary teal, the same in both
 * themes, so that its white text stays readable (the filled primary is too light for it).
 */
export const CENTRE_BADGE_COLOR = "var(--mantine-color-teal-9)";

/** Remembers the chosen colour scheme (system / light / dark) between runs. */
export const colorSchemeManager = localStorageColorSchemeManager({ key: "dzhins.color-scheme" });
