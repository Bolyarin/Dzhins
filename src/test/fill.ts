import type { UserEvent } from "@testing-library/user-event";

/**
 * Puts the whole text into a field in one input event. `user.type` sends every key on its
 * own and each one re-renders the form, which takes seconds for a long text in jsdom and
 * ran tests into their timeout when all files run in parallel.
 */
export async function fill(user: UserEvent, field: Element, text: string) {
  await user.click(field);
  await user.paste(text);
}
