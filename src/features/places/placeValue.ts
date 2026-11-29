/** A chosen place (`id`), or typed text that is not a place yet (`id` null). */
export interface PlaceValue {
  id: number | null;
  text: string;
}

export const NO_PLACE: PlaceValue = { id: null, text: "" };
