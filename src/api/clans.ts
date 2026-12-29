import { invoke } from "@tauri-apps/api/core";
import type { FamilyData, PersonBrief } from "./families";
import type { HistoryState } from "./history";
import type { Edited } from "./people";
import type { LabelColor } from "./relations";

/** The types below mirror `src-tauri/src/tree/clans.rs`. */

/** Longest clan name (`MAX_CLAN_CHARS` on the Rust side). */
export const MAX_CLAN_CHARS = 50;
/** Longest description of a clan (`MAX_CLAN_NOTE_CHARS` on the Rust side). */
export const MAX_CLAN_NOTE_CHARS = 2000;

export interface ClanData {
  name: string;
  color: LabelColor;
  /** The description: plain text, "" for none. */
  note: string;
}

export interface Clan extends ClanData {
  id: number;
}

/** A clan of a person. */
export interface HeldClan {
  clanId: number;
  /** Whom it comes from down the father line; null when given by hand. */
  founder: number | null;
}

/** The clans of the tree and who has them, worked out on every read (spec 5.13). */
export interface Clans {
  clans: Clan[];
  /** By the id of the person; people without a clan are left out. */
  people: Record<string, HeldClan[]>;
  /** Everybody named as a founder in `people`, by id. */
  founders: Record<string, PersonBrief>;
}

export const clansApi = {
  all: () => invoke<Clans>("clans"),
  /** Creates a clan and gives it to a person, in one step; returns its id. */
  create: (clan: ClanData, personId: number | null) =>
    invoke<Edited<number>>("create_clan", { clan, personId }),
  update: (id: number, clan: ClanData) => invoke<HistoryState>("update_clan", { id, clan }),
  delete: (id: number) => invoke<HistoryState>("delete_clan", { id }),
  addToPerson: (personId: number, clanId: number) =>
    invoke<HistoryState>("add_person_clan", { personId, clanId }),
  removeFromPerson: (personId: number, clanId: number) =>
    invoke<HistoryState>("remove_person_clan", { personId, clanId }),
  /** How many people would lose a clan, and get it by hand instead. */
  previewDeletePerson: (id: number) => invoke<number>("preview_delete_person", { id }),
  previewDeleteFamily: (id: number) => invoke<number>("preview_delete_family", { id }),
  previewUpdateFamily: (id: number, family: FamilyData) =>
    invoke<number>("preview_update_family", { id, family }),
};
