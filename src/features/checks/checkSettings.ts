import { DEFAULT_CHECK_SETTINGS, type CheckSettings } from "../../api/checks";
import { storedValue } from "../settings/preferences";

export const CHECK_SETTING_FIELDS = [
  "maxAge",
  "minParentAge",
  "maxMotherAge",
  "maxFatherAge",
  "minMarriageAge",
] as const satisfies readonly (keyof CheckSettings)[];

/** The largest threshold the checks take (`CheckSettings::checked` on the Rust side). */
export const MAX_THRESHOLD = 200;

/** The thresholds of the data checks, remembered for all trees (spec 7.1). */
export const checkSettings = storedValue<CheckSettings>(
  "dzhins.checkSettings",
  DEFAULT_CHECK_SETTINGS,
  (value) => {
    if (typeof value !== "object" || value === null) return undefined;
    const stored = value as Record<string, unknown>;
    const settings = { ...DEFAULT_CHECK_SETTINGS };
    for (const field of CHECK_SETTING_FIELDS) {
      const years = stored[field];
      if (typeof years === "number" && Number.isInteger(years) && years >= 0) {
        settings[field] = Math.min(years, MAX_THRESHOLD);
      }
    }
    return settings;
  },
);
