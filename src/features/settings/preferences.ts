import { useSyncExternalStore } from "react";

/** A setting kept in localStorage (as JSON) that components can subscribe to. */
export interface StoredValue<T> {
  get: () => T;
  set: (value: T) => void;
  subscribe: (listener: () => void) => () => void;
}

export function storedValue<T>(
  key: string,
  fallback: T,
  parse: (value: unknown) => T | undefined,
): StoredValue<T> {
  const listeners = new Set<() => void>();
  // Cached by the raw text, so `get` returns the same object until the value changes
  // (which useSyncExternalStore needs) and a cleared storage is noticed.
  let cachedRaw: string | null = null;
  let cachedValue = fallback;

  const get = () => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      // Storage can be unavailable; the setting then keeps its default.
    }
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      cachedValue = fallback;
      if (raw !== null) {
        try {
          cachedValue = parse(JSON.parse(raw)) ?? fallback;
        } catch {
          // Damaged value: use the default.
        }
      }
    }
    return cachedValue;
  };

  return {
    get,
    set(value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        return;
      }
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function useStoredValue<T>(store: StoredValue<T>): T {
  return useSyncExternalStore(store.subscribe, store.get);
}
