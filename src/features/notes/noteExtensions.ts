import { Link } from "@mantine/tiptap";
import { openUrl } from "@tauri-apps/plugin-opener";
import StarterKit from "@tiptap/starter-kit";
import type { MouseEvent } from "react";

/**
 * What a note can contain (spec 5.10): paragraphs, bold, italic, underline, strike,
 * lists and links. Anything else in stored HTML (scripts, event handlers, unknown tags)
 * is dropped when the editor reads it, so notes are never inserted into the page as
 * raw HTML.
 */
export const NOTE_EXTENSIONS = [
  StarterKit.configure({
    heading: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    // Mantine's Link (below) adds the keyboard shortcut for the link control.
    link: false,
  }),
  Link.configure({ openOnClick: false, autolink: true, defaultProtocol: "https" }),
];

/** Links in notes open in the system's browser, and only these kinds (spec 5.10). */
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/** Catches clicks on links inside a note so the app window never navigates away. */
export function handleNoteClick(event: MouseEvent<HTMLElement>): void {
  const link = (event.target as HTMLElement).closest("a");
  if (!link) return;
  event.preventDefault();
  const href = link.getAttribute("href") ?? "";
  if (SAFE_LINK.test(href)) {
    openUrl(href).catch((error: unknown) => console.error("Could not open the link", error));
  }
}

/** The HTML to store: "" for an empty note. */
export function noteHtml(editor: { isEmpty: boolean; getHTML: () => string }): string {
  return editor.isEmpty ? "" : editor.getHTML();
}
