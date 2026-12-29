import { storedValue, type StoredValue } from "../settings/preferences";
import { DEFAULT_OLDEST, type DirectedChart, type Side } from "./layout";

/** Where the oldest generation can be, in the order of the select. */
export const SIDES: readonly Side[] = ["top", "bottom", "left", "right"];

const parseSide = (value: unknown) => SIDES.find((side) => side === value);

const directionSetting = (kind: DirectedChart) =>
  storedValue<Side>(`dzhins.chart.${kind}.direction`, DEFAULT_OLDEST[kind], parseSide);

/** The side of the oldest generation, remembered for each chart (spec 6.1). */
export const directionSettings: Record<DirectedChart, StoredValue<Side>> = {
  ancestors: directionSetting("ancestors"),
  descendants: directionSetting("descendants"),
  hourglass: directionSetting("hourglass"),
  whole: directionSetting("whole"),
};
