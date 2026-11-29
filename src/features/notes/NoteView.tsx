import { Typography } from "@mantine/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect } from "react";
import { handleNoteClick, NOTE_EXTENSIONS } from "./noteExtensions";

/**
 * Shows a formatted note. It goes through the editor's schema (read-only), never into
 * the page as raw HTML, so a note from an imported file cannot run anything.
 */
export function NoteView({ html }: { html: string }) {
  const editor = useEditor({ extensions: NOTE_EXTENSIONS, content: html, editable: false });

  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.commands.setContent(html);
  }, [editor, html]);

  return (
    <Typography onClick={handleNoteClick} fz="sm">
      <EditorContent editor={editor} />
    </Typography>
  );
}
