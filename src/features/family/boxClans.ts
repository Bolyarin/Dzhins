import { DEFAULT_THEME } from "@mantine/core";
import type { Clan } from "../../api/clans";
import type { Sex } from "../../api/people";
import type { PersonClan } from "../clans/useClans";
import type { BoxSettings } from "./boxSettings";

/** The colour of a clan as hex: an exported chart has no CSS variables. */
export function clanHex(clan: Clan): string {
  return DEFAULT_THEME.colors[clan.color][6];
}

/** The colour of a person's box: by sex, or by the first clan; null without a clan. */
export function boxColor(
  sex: Sex,
  clans: readonly PersonClan[],
  settings: BoxSettings,
): string | null {
  if (!settings.colorByClan) return settings.colors[sex];
  return clans[0] ? clanHex(clans[0].clan) : null;
}

/** What the clan line of a box says: the first clan and " +N" for the others. */
export function clanLineText(clans: readonly PersonClan[]): { name: string; others: string } {
  return {
    name: clans[0]?.clan.name ?? "",
    others: clans.length > 1 ? ` +${clans.length - 1}` : "",
  };
}

/** The clans for the tooltip of a box; none when the boxes do not show clans. */
export function clanNames(clans: readonly PersonClan[], settings: BoxSettings): string[] {
  return settings.clan || settings.colorByClan ? clans.map(({ clan }) => clan.name) : [];
}
