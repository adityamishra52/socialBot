import { bookForm, type BookForm } from "./bookTypes";

// How a paragraph of a creative book is laid out. The text stays plain strings (so the editor, AI
// revisions and placeholders work the same for every book); its look comes from its shape:
//   story:  "* * *" is a centred scene break;
//   script: "NAME\n(note)\nline" is dialogue (a centred cue, an indented note and line),
//           "CUT TO:" / "FADE OUT." a right-aligned transition, anything else action;
//   poetry: every stanza keeps its line breaks;
//   comic:  "Panel 2: ..." starts a panel, "NAME: ..." is a balloon, "CAPTION: ..." / "SFX: ...".
// Each result is a paragraph block: { variant, text, lead? }. No variant = an ordinary paragraph.

export type Variant = "break" | "action" | "character" | "paren" | "dialogue" | "transition" | "verse" | "panel" | "caption" | "speech";
export type Piece = { variant?: Variant; text: string; lead?: string };

export const SCENE_BREAK = "* * *";
const CUE = /^[A-Z0-9][A-Z0-9 .'’()&-]{0,40}$/;
const TRANSITION = /^(?:[A-Z ]+ TO:|FADE (?:IN|OUT)[.:]?|CUT TO BLACK[.:]?|BLACKOUT[.:]?|CURTAIN[.:]?|END OF (?:ACT|SCENE)[ A-Z0-9]*[.:]?)$/;
const PANEL = /^(Panel\s+\d+[:.])\s*/i;
const TAGGED = /^(CAPTION|SFX|NARRATION)\s*:\s*/;
const SPEAKER = /^([A-Z][A-Z0-9 .'’-]{0,30}(?:\s\([A-Z .']+\))?):\s+/;

/** The blocks one paragraph of a book in `form` is laid out as. */
export function formatParagraph(form: BookForm, text: string): Piece[] {
  const trimmed = String(text || "").trim();
  if (form === "nonfiction") return [{ text }];
  if (/^\*\s*\*\s*\*$/.test(trimmed)) return [{ variant: "break", text: SCENE_BREAK }];
  if (form === "story") return [{ text }];
  if (form === "poetry") return [{ variant: "verse", text: trimmed }];
  if (form === "script") {
    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 2 && CUE.test(lines[0]) && /[A-Z]/.test(lines[0])) {
      return [{ variant: "character", text: lines[0] }, ...lines.slice(1).map((l): Piece => (/^\(.*\)$/.test(l) ? { variant: "paren", text: l } : { variant: "dialogue", text: l }))];
    }
    if (TRANSITION.test(trimmed)) return [{ variant: "transition", text: trimmed }];
    return [{ variant: "action", text: trimmed.replace(/\s*\n\s*/g, " ") }];
  }
  // comic
  let m = PANEL.exec(trimmed);
  if (m) return [{ variant: "panel", lead: m[1].replace(/\.$/, ":"), text: trimmed.slice(m[0].length) }];
  m = TAGGED.exec(trimmed);
  if (m) return [{ variant: "caption", lead: `${m[1]}:`, text: trimmed.slice(m[0].length) }];
  m = SPEAKER.exec(trimmed);
  if (m) return [{ variant: "speech", lead: `${m[1]}:`, text: trimmed.slice(m[0].length) }];
  return [{ text }];
}

/** The book's form, for the layout. */
export const formOfProject = (project: any): BookForm => (project?.mode === "book" ? bookForm(project?.options?.book_type) : "nonfiction");

/** How each variant looks, shared by the preview, Word, EPUB and PDF. Indents are shares of the text width. */
export const VARIANT_STYLE: Record<Variant, { align?: "center" | "right" | "left"; left?: number; right?: number; bold?: boolean; italic?: boolean; keepNext?: boolean; before?: number; lines?: boolean }> = {
  break: { align: "center", before: 0.5 },
  action: { align: "left", before: 0.6 },
  character: { align: "left", left: 0.36, keepNext: true, before: 0.8 },
  paren: { align: "left", left: 0.28, right: 0.3, italic: true, keepNext: true },
  dialogue: { align: "left", left: 0.18, right: 0.18 },
  transition: { align: "right", before: 0.6 },
  verse: { align: "left", lines: true, before: 0.7 },
  panel: { align: "left", before: 0.7 },
  caption: { align: "left", left: 0.06, italic: true },
  speech: { align: "left", left: 0.06 },
};
