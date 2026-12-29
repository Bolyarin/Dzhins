import type { TFunction } from "i18next";
import { errorMessage, isAppError } from "../../api/errors";
import { lifespan } from "../families/relatives";
import { formatName, type NameFormat } from "../people/names";
import type { PersonClan } from "./useClans";

/** "Петър Желев" and "1840–1901" ("" without years) of the man a clan comes from. */
export function founderText(
  founder: NonNullable<PersonClan["founder"]>,
  format: NameFormat,
  t: TFunction,
): { name: string; years: string } {
  return {
    name: formatName(founder.name, format) || t("people.unnamed"),
    years: lifespan(founder.birth, founder.death, t),
  };
}

/** "наследен по бащина линия от Петър Желев (1840–1901)" or "добавен ръчно". */
export function clanOrigin({ founder }: PersonClan, format: NameFormat, t: TFunction): string {
  if (founder === null) return t("clans.manual");
  const { name, years } = founderText(founder, format, t);
  return `${t("clans.inheritedFrom")} ${name}${years && ` (${years})`}`;
}

/** The message for a clan that could not be saved. */
export function clanError(t: TFunction, error: unknown): string {
  return isAppError(error) && error.code === "alreadyExists"
    ? t("clans.duplicate")
    : errorMessage(t, error);
}
