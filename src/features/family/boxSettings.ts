import { SEXES, type Sex } from "../../api/people";
import { storedValue, useStoredValue } from "../settings/preferences";

/** What the person boxes show and their colours by sex (spec 6.1, 9). */
export interface BoxSettings {
  photo: boolean;
  years: boolean;
  birthPlace: boolean;
  /** A line with the first clan (spec 5.13). */
  clan: boolean;
  /** The colour is of the first clan and not by sex. */
  colorByClan: boolean;
  colors: Record<Sex, string>;
}

export const DEFAULT_BOX_COLORS: Record<Sex, string> = {
  male: "#4a8fe7",
  female: "#e5689f",
  other: "#9a6ad6",
  unknown: "#9aa0a6",
};

export const DEFAULT_BOX_SETTINGS: BoxSettings = {
  photo: true,
  years: true,
  birthPlace: false,
  clan: false,
  colorByClan: false,
  colors: DEFAULT_BOX_COLORS,
};

const COLOR = /^#[0-9a-f]{6}$/i;

/** Reads stored settings; anything missing or damaged falls back to the default. */
export function parseBoxSettings(value: unknown): BoxSettings | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const stored = value as Partial<Record<keyof BoxSettings, unknown>>;
  const flag = (key: Exclude<keyof BoxSettings, "colors">) =>
    typeof stored[key] === "boolean" ? stored[key] : DEFAULT_BOX_SETTINGS[key];
  const colors = { ...DEFAULT_BOX_COLORS };
  if (typeof stored.colors === "object" && stored.colors !== null) {
    for (const sex of SEXES) {
      const color = (stored.colors as Record<string, unknown>)[sex];
      if (typeof color === "string" && COLOR.test(color)) colors[sex] = color.toLowerCase();
    }
  }
  return {
    photo: flag("photo"),
    years: flag("years"),
    birthPlace: flag("birthPlace"),
    clan: flag("clan"),
    colorByClan: flag("colorByClan"),
    colors,
  };
}

export const boxSetting = storedValue<BoxSettings>(
  "dzhins.personBox",
  DEFAULT_BOX_SETTINGS,
  parseBoxSettings,
);

export function useBoxSettings(): BoxSettings {
  return useStoredValue(boxSetting);
}
