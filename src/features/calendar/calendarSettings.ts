import { storedValue } from "../settings/preferences";
import { DEFAULT_FILTERS, type CalendarFilters } from "./calendar";

/** The calendar's filters, remembered between sessions (spec 6.15). */
export const calendarFilters = storedValue<CalendarFilters>(
  "dzhins.calendar.filters",
  DEFAULT_FILTERS,
  (value) => {
    if (typeof value !== "object" || value === null) return undefined;
    const stored = value as Record<string, unknown>;
    const flag = (key: keyof CalendarFilters) =>
      typeof stored[key] === "boolean" ? stored[key] : DEFAULT_FILTERS[key];
    return {
      births: flag("births"),
      marriages: flag("marriages"),
      deaths: flag("deaths"),
      livingOnly: flag("livingOnly"),
    };
  },
);
