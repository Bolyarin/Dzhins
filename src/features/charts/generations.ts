import { MAX_GENERATIONS } from "../../api/families";
import { storedValue, type StoredValue } from "../settings/preferences";
import type { GenerationChart } from "./layout";

export { MAX_GENERATIONS };
export const MIN_GENERATIONS = 2;
export const DEFAULT_GENERATIONS = 4;

/** Every number of generations a chart can show, as text for a select. */
export const GENERATION_CHOICES = Array.from(
  { length: MAX_GENERATIONS - MIN_GENERATIONS + 1 },
  (_, index) => String(index + MIN_GENERATIONS),
);

const parseGenerations = (value: unknown) =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= MIN_GENERATIONS &&
  value <= MAX_GENERATIONS
    ? value
    : undefined;

/** How many generations each chart shows at first (spec 6.11, 6.12). */
const DEFAULTS: Record<GenerationChart, number> = {
  ancestors: DEFAULT_GENERATIONS,
  descendants: DEFAULT_GENERATIONS,
  hourglass: 3,
  fan: 5,
};

/** The charts in the order of the menu (and of the settings). */
export const CHART_KINDS: readonly GenerationChart[] = [
  "ancestors",
  "descendants",
  "hourglass",
  "fan",
];

/**
 * The number of generations, remembered for each chart (spec 6.11, 6.12) and set in
 * the settings too (spec 9).
 */
export const generationSettings = Object.fromEntries(
  CHART_KINDS.map((kind) => [
    kind,
    storedValue(`dzhins.chart.${kind}.generations`, DEFAULTS[kind], parseGenerations),
  ]),
) as Record<GenerationChart, StoredValue<number>>;
