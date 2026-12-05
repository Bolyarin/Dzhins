import { MAX_GENERATIONS } from "../../api/families";
import { storedValue } from "../settings/preferences";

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

/**
 * The number of generations, remembered for each chart (spec 6.11) and set in the
 * settings too (spec 9).
 */
export const generationSettings = {
  ancestors: storedValue(
    "dzhins.chart.ancestors.generations",
    DEFAULT_GENERATIONS,
    parseGenerations,
  ),
  descendants: storedValue(
    "dzhins.chart.descendants.generations",
    DEFAULT_GENERATIONS,
    parseGenerations,
  ),
};
