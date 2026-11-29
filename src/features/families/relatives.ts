import type { TFunction } from "i18next";
import type { ChildRelation, RelativeKind } from "../../api/families";
import type { Sex } from "../../api/people";
import type { DateValue } from "../../lib/dates";

function yearOf(date: DateValue | null | undefined): number | undefined {
  return date?.start?.year ?? date?.end?.year;
}

/** "1890–1950", "р. 1890", "п. 1950" or "" (spec 6.1). */
export function lifespan(
  birth: DateValue | null | undefined,
  death: DateValue | null | undefined,
  t: TFunction,
): string {
  const born = yearOf(birth);
  const died = yearOf(death);
  if (born !== undefined && died !== undefined) return `${born}–${died}`;
  if (born !== undefined) return t("relatives.born", { year: born });
  if (died !== undefined) return t("relatives.died", { year: died });
  return "";
}

/**
 * A surname in the form that fits the sex, the Bulgarian way:
 * Петров → Петрова, Петрова → Петров, Петровски → Петровска (and Petrov → Petrova).
 */
export function surnameFor(surname: string, sex: Sex): string {
  const name = surname.trim();
  if (sex === "female") {
    if (/(ов|ев|ин)$/.test(name)) return `${name}а`;
    if (/(ov|ev|in)$/i.test(name)) return `${name}a`;
    if (/ски$/.test(name)) return `${name.slice(0, -1)}а`;
    if (/ski$/i.test(name)) return `${name.slice(0, -1)}a`;
  } else if (sex === "male") {
    if (/(ова|ева|ина|ova|eva|ina)$/i.test(name)) return name.slice(0, -1);
    if (/ска$/.test(name)) return `${name.slice(0, -1)}и`;
    if (/ska$/i.test(name)) return `${name.slice(0, -1)}i`;
  }
  return name;
}

/** The sex a new relative starts with: a father is a man, a partner the opposite sex. */
export function defaultSex(kind: RelativeKind, personSex: Sex): Sex {
  switch (kind) {
    case "father":
      return "male";
    case "mother":
      return "female";
    case "partner":
      return personSex === "male" ? "female" : personSex === "female" ? "male" : "unknown";
    default:
      return "unknown";
  }
}

/**
 * What to say about how a child is related to its parents, when it is not simply
 * biological: "осиновено", or "доведено за Мария" when only one relation differs.
 */
export function relationNote(
  relations: [ChildRelation, ChildRelation],
  partnerNames: [string | null, string | null],
  t: TFunction,
): string {
  const notes: string[] = [];
  const present = [0, 1].filter((i) => partnerNames[i] !== null);
  const shown = present.map((i) => relations[i] as ChildRelation);
  if (shown.length === 0 || shown.every((relation) => relation === "biological")) return "";
  if (shown.length === 1 || shown[0] === shown[1]) {
    return t(`childRelations.${shown[0] as ChildRelation}`);
  }
  for (const i of present) {
    const relation = relations[i] as ChildRelation;
    if (relation !== "biological") {
      notes.push(
        t("relatives.relationTo", {
          relation: t(`childRelations.${relation}`),
          name: partnerNames[i] ?? "",
        }),
      );
    }
  }
  return notes.join(", ");
}
