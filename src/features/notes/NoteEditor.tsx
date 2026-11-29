import { Input } from "@mantine/core";
import { RichTextEditor } from "@mantine/tiptap";
import { useEditor } from "@tiptap/react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { handleNoteClick, NOTE_EXTENSIONS, noteHtml } from "./noteExtensions";

interface NoteEditorProps {
  label: string;
  /** HTML; "" for an empty note. */
  value: string;
  onChange: (html: string) => void;
}

/** A formatted note: bold, italic, underline, lists, links (spec 5.10). */
export function NoteEditor({ label, value, onChange }: NoteEditorProps) {
  const { t } = useTranslation();
  const labelId = useId();
  // The editor keeps its own content; `value` only seeds it.
  const editor = useEditor({
    extensions: NOTE_EXTENSIONS,
    content: value,
    onUpdate: ({ editor }) => onChange(noteHtml(editor)),
    editorProps: { attributes: { "aria-labelledby": labelId, role: "textbox" } },
  });

  return (
    <Input.Wrapper label={label} labelProps={{ id: labelId }}>
      <RichTextEditor
        editor={editor}
        labels={{
          boldControlLabel: t("notes.bold"),
          italicControlLabel: t("notes.italic"),
          underlineControlLabel: t("notes.underline"),
          strikeControlLabel: t("notes.strike"),
          bulletListControlLabel: t("notes.bulletList"),
          orderedListControlLabel: t("notes.orderedList"),
          linkControlLabel: t("notes.link"),
          unlinkControlLabel: t("notes.unlink"),
          clearFormattingControlLabel: t("notes.clearFormatting"),
          linkEditorInputLabel: t("notes.linkAddress"),
          linkEditorInputPlaceholder: "https://…",
          linkEditorSave: t("notes.linkSave"),
          linkEditorExternalLink: t("notes.link"),
          linkEditorInternalLink: t("notes.link"),
        }}
        onClick={handleNoteClick}
      >
        <RichTextEditor.Toolbar>
          <RichTextEditor.ControlsGroup>
            <RichTextEditor.Bold />
            <RichTextEditor.Italic />
            <RichTextEditor.Underline />
            <RichTextEditor.Strikethrough />
            <RichTextEditor.ClearFormatting />
          </RichTextEditor.ControlsGroup>
          <RichTextEditor.ControlsGroup>
            <RichTextEditor.BulletList />
            <RichTextEditor.OrderedList />
          </RichTextEditor.ControlsGroup>
          <RichTextEditor.ControlsGroup>
            <RichTextEditor.Link />
            <RichTextEditor.Unlink />
          </RichTextEditor.ControlsGroup>
        </RichTextEditor.Toolbar>
        <RichTextEditor.Content mih={80} />
      </RichTextEditor>
    </Input.Wrapper>
  );
}
