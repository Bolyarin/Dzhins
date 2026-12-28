import { DEFAULT_THEME } from "@mantine/core";
import { expect, test } from "vitest";
import { CENTRE_BADGE_COLOR } from "./theme";

/** WCAG relative luminance of "#rrggbb". */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test("the white text of the centre badge is readable (WCAG AA)", () => {
  const [, color = "", shade = ""] = /--mantine-color-(\w+)-(\d)/.exec(CENTRE_BADGE_COLOR) ?? [];
  const background = DEFAULT_THEME.colors[color]?.[Number(shade)] ?? "";

  // Against white, whose luminance is 1.
  const contrast = (1 + 0.05) / (luminance(background) + 0.05);

  expect(contrast).toBeGreaterThanOrEqual(4.5);
});
