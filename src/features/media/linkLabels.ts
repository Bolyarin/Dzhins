import type { TFunction } from "i18next";
import { ownerKey, type LinkInfo } from "../../api/media";
import type { DateValue } from "../../lib/dates";
import { eventLabel } from "../people/eventText";
import { formatName, type NameFormat } from "../people/names";

/** How a record a media item is connected with is shown, and where it leads. */
export interface LinkLabel {
  key: string;
  /** "Иван Петров", "Раждане, 1890 · Иван Петров", "Източник: Регистър"… */
  text: string;
  /** The page of the record, if it has one. */
  to: string | null;
}

export function linkLabel(
  info: LinkInfo,
  t: TFunction,
  nameFormat: NameFormat,
  formatDate: (value: DateValue | null) => string,
): LinkLabel {
  const names =
    info.names
      .map((name) => formatName(name, nameFormat) || t("people.unnamed"))
      .join(t("relatives.and")) || t("people.unnamed");
  const profile = info.personId === null ? null : `/people/${info.personId}`;
  const owner = info.owner;
  let text: string;
  let to = profile;
  if ("person" in owner) {
    text = names;
  } else if ("family" in owner) {
    text = t("media.links.family", { names });
  } else if ("event" in owner) {
    const kind = info.eventKind
      ? eventLabel(t, {
          kind: info.eventKind,
          customKind: info.eventCustomKind,
          bothRites: info.eventBothRites,
        })
      : "";
    text = `${[kind, formatDate(info.eventDate)].filter(Boolean).join(", ")} · ${names}`;
  } else if ("source" in owner) {
    text = t("media.links.source", { title: info.title });
    to = `/sources?source=${owner.source}`;
  } else {
    text = t("media.links.place", { title: info.title });
    to = `/places?place=${owner.place}`;
  }
  return { key: ownerKey(owner), text, to };
}
