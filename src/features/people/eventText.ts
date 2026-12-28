import type { TFunction } from "i18next";
import type { EventKind } from "../../api/people";
import type { DateValue } from "../../lib/dates";

/** "Раждане", the user's own type, or "Граждански и църковен брак" for both in one event. */
export function eventLabel(
  t: TFunction,
  event: { kind: EventKind; customKind?: string; bothRites?: boolean },
): string {
  if (event.kind === "other" && event.customKind) return event.customKind;
  return event.bothRites ? t("events.bothRitesKind") : t(`eventKinds.${event.kind}`);
}

/**
 * When an event was, with its time and when a birth was registered: "5 март 1890, 14:30
 * (записан 12 апр. 1891)", or "" when nothing is known. `convert` is for `formatDate`.
 */
export function eventDateText(
  t: TFunction,
  formatDate: (value: DateValue | null, convert?: boolean) => string,
  event: { date: DateValue | null; time: string | null; registered: DateValue | null },
  convert = false,
): string {
  const when = [formatDate(event.date, convert), event.time].filter(Boolean).join(", ");
  if (!event.registered) return when;
  const registered = t("events.registeredOn", { date: formatDate(event.registered, convert) });
  return when ? `${when} (${registered})` : registered;
}
