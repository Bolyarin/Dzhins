import { useMemo } from "react";
import { storedValue, useStoredValue } from "../settings/preferences";
import {
  guessDefinite,
  STANDARD_WORDS,
  withLocalWords,
  WORD_IDS,
  type BgWords,
  type LocalWord,
  type LocalWords,
  type WordId,
} from "./kinshipWords";

export const MAX_SET_NAME_CHARS = 60;
export const MAX_WORD_CHARS = 60;

/** A named set of local words; the relatives without one have the standard word. */
export interface WordSet {
  id: number;
  name: string;
  words: LocalWords;
}

export interface WordSets {
  /** The set in use, or null for the standard words. */
  active: number | null;
  sets: readonly WordSet[];
}

const NO_SETS: WordSets = { active: null, sets: [] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseWords(value: unknown): LocalWords {
  const words: Partial<Record<WordId, LocalWord>> = {};
  if (!isRecord(value)) return words;
  for (const id of WORD_IDS) {
    const stored = value[id];
    if (!isRecord(stored)) continue;
    const word = text(stored.word);
    const definite = text(stored.definite);
    if (word) words[id] = definite ? { word, definite } : { word };
  }
  return words;
}

/** What can be read of the stored sets; whatever is damaged is left out. */
function parseSets(value: unknown): WordSets | undefined {
  if (!isRecord(value) || !Array.isArray(value.sets)) return undefined;
  const sets: WordSet[] = [];
  for (const stored of value.sets as unknown[]) {
    if (!isRecord(stored)) continue;
    const { id } = stored;
    const name = text(stored.name);
    if (typeof id !== "number" || !Number.isSafeInteger(id) || !name) continue;
    if (sets.some((set) => set.id === id)) continue;
    sets.push({ id, name, words: parseWords(stored.words) });
  }
  const active = sets.find((set) => set.id === value.active)?.id ?? null;
  return { active, sets };
}

/** The user's sets of local kinship words, kept on this computer (spec 9). */
export const wordSetsSetting = storedValue<WordSets>("dzhins.kinshipWords", NO_SETS, parseSets);

/** The words the set in use gives. */
export function useKinshipWords(): BgWords {
  const { active, sets } = useStoredValue(wordSetsSetting);
  const words = sets.find((set) => set.id === active)?.words;
  return useMemo(() => (words ? withLocalWords(words) : STANDARD_WORDS), [words]);
}

/** Adds a set and returns its id. */
export function addSet(name: string, words: LocalWords = {}): number {
  const { active, sets } = wordSetsSetting.get();
  const id = Math.max(0, ...sets.map((set) => set.id)) + 1;
  wordSetsSetting.set({ active, sets: [...sets, { id, name: name.trim(), words }] });
  return id;
}

function updateSet(id: number, change: (set: WordSet) => WordSet) {
  const { active, sets } = wordSetsSetting.get();
  wordSetsSetting.set({ active, sets: sets.map((set) => (set.id === id ? change(set) : set)) });
}

export function renameSet(id: number, name: string) {
  updateSet(id, (set) => ({ ...set, name: name.trim() }));
}

/** Deletes a set; if it was in use, the standard words are used again. */
export function deleteSet(id: number) {
  const { active, sets } = wordSetsSetting.get();
  wordSetsSetting.set({
    active: active === id ? null : active,
    sets: sets.filter((set) => set.id !== id),
  });
}

export function activateSet(id: number | null) {
  wordSetsSetting.set({ ...wordSetsSetting.get(), active: id });
}

function changeWord(setId: number, id: WordId, local: LocalWord | null) {
  updateSet(setId, (set) => {
    const words = { ...set.words };
    if (local) words[id] = local;
    else delete words[id];
    return { ...set, words };
  });
}

/** Sets a local word; an empty one means the standard word. A new word has a new definite form. */
export function setWord(setId: number, id: WordId, typed: string) {
  const word = typed.trim();
  const current = wordSetsSetting.get().sets.find((set) => set.id === setId)?.words[id];
  if (word === (current?.word ?? "")) return;
  changeWord(setId, id, word ? { word } : null);
}

/** Corrects the definite form of a local word; an empty one means the guessed form. */
export function setDefinite(setId: number, id: WordId, typed: string) {
  const current = wordSetsSetting.get().sets.find((set) => set.id === setId)?.words[id];
  if (!current) return;
  const definite = typed.trim();
  const { word } = current;
  changeWord(
    setId,
    id,
    definite && definite !== guessDefinite(word) ? { word, definite } : { word },
  );
}
