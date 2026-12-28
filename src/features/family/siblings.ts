import { storedValue } from "../settings/preferences";

/** Whether the family view shows the brothers and sisters (spec 6.10), for all trees. */
export const siblingsSetting = storedValue<boolean>("dzhins.familySiblings", true, (value) =>
  typeof value === "boolean" ? value : undefined,
);
