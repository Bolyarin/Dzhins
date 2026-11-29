import type { NameFields } from "../../api/people";
import { storedValue, useStoredValue } from "../settings/preferences";

/** How names are shown (spec 5.2). */
export const NAME_FORMATS = ["givenSurname", "givenPatronymicSurname", "surnameGiven"] as const;
export type NameFormat = (typeof NAME_FORMATS)[number];

export const nameFormatSetting = storedValue<NameFormat>(
  "dzhins.nameFormat",
  "givenSurname",
  (value) =>
    (NAME_FORMATS as readonly unknown[]).includes(value) ? (value as NameFormat) : undefined,
);

export function useNameFormat(): NameFormat {
  return useStoredValue(nameFormatSetting);
}

function join(...parts: string[]): string {
  return parts.filter((part) => part !== "").join(" ");
}

/**
 * The name as shown in lists and titles, e.g. "Иван Петров", "Иван Георгиев Петров" or
 * "Петров, Иван". Titles (prefix) have their own column and are left out. Returns ""
 * for a person without a name; the UI shows "(без име)" then.
 */
export function formatName(name: NameFields, format: NameFormat): string {
  let text: string;
  switch (format) {
    case "givenSurname":
      text = join(name.given, name.surname, name.suffix);
      break;
    case "givenPatronymicSurname":
      text = join(name.given, name.patronymic, name.surname, name.suffix);
      break;
    case "surnameGiven": {
      const first = join(name.given, name.suffix);
      text = name.surname && first ? `${name.surname}, ${first}` : name.surname || first;
      break;
    }
  }
  // Someone known only by a nickname or a maiden name still gets a name.
  return text || join(name.nickname, name.birthSurname, name.patronymic);
}

/** Every part of a name in one string, for searching. */
export function allNameParts(name: NameFields): string {
  return join(
    name.prefix,
    name.given,
    name.patronymic,
    name.surname,
    name.birthSurname,
    name.nickname,
    name.suffix,
  );
}
