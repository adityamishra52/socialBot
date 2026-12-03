// Kinds of book, writing voices and narration: one list for the wizard (labels, groups) and the
// writer (directions for the prompts). The `form` decides how a book is planned, written and laid out:
//   "nonfiction": research and citations, chapters in sections (the original book writer);
//   "story": a novel (or short stories): story outline, chapters in scenes, no citations;
//   "script": a screenplay or stage play: scene headings, action, character cues and dialogue;
//   "poetry": a collection of poems in parts, line breaks kept;
//   "comic": a comic script, page by page and panel by panel, with one AI picture per page.

export type BookForm = "nonfiction" | "story" | "script" | "poetry" | "comic";
export type BookType = { label: string; group: string; form: BookForm; direction: string; anthology?: boolean };

export const BOOK_GROUPS = ["Non-fiction and academic", "History and life stories", "Fiction", "Novels and humour", "Scripts, comics and poetry"];

export const BOOK_TYPES: Record<string, BookType> = {
  // Non-fiction and academic
  textbook: { label: "Textbook", group: BOOK_GROUPS[0], form: "nonfiction", direction: "Textbook for students: each chapter opens with learning objectives, explains concepts step by step with examples, and ends with a summary, key terms and review questions." },
  academic: { label: "Academic monograph", group: BOOK_GROUPS[0], form: "nonfiction", direction: "Academic monograph: a sustained, evidence-based argument across chapters with thorough engagement with the literature." },
  reference: { label: "Reference / handbook", group: BOOK_GROUPS[0], form: "nonfiction", direction: "Reference handbook: authoritative, well-organised chapters a professional can consult, with clear headings and practical guidance." },
  guide: { label: "Practical guide", group: BOOK_GROUPS[0], form: "nonfiction", direction: "Practical guide: step-by-step, actionable chapters with checklists, examples and case studies." },
  popular: { label: "Popular non-fiction", group: BOOK_GROUPS[0], form: "nonfiction", direction: "Popular non-fiction for general readers: engaging narrative, plain language, stories and examples, accurate science." },
  research_summary: { label: "Review book (state of the art)", group: BOOK_GROUPS[0], form: "nonfiction", direction: "Research compendium: chapters that each synthesise the published research on one sub-topic, with critical comparison of studies, ending with open questions." },
  // History and life stories
  history: { label: "History", group: BOOK_GROUPS[1], form: "nonfiction", direction: "History book: a clear, vivid narrative of events, people and causes in time order where it helps, grounded in the published historical record, weighing interpretations and never inventing dates, names, quotations or events." },
  biography: { label: "Biography / memoir", group: BOOK_GROUPS[1], form: "nonfiction", direction: "Biography or memoir: the story of a life told with warmth and narrative drive, every fact about the person taken from the author's material or the published record; where the author's material is thin, reflect rather than invent." },
  self_help: { label: "Self-help / personal growth", group: BOOK_GROUPS[1], form: "nonfiction", direction: "Self-help book: warm, encouraging and practical; each chapter names a problem, explains why it happens using the evidence, and gives exercises and steps the reader can try." },
  historical_fiction: { label: "Historical fiction", group: BOOK_GROUPS[1], form: "story", direction: "Historical fiction: an original story set in a real period, with its customs, speech, clothes, politics and daily life rendered faithfully; invented characters live through real events, and real historical figures act only as the record allows." },
  // Fiction
  romance: { label: "Romance / love story", group: BOOK_GROUPS[2], form: "story", direction: "A romance novel: the growing relationship between the two leads is the heart of the story, with chemistry, longing, misunderstandings and obstacles that keep them apart, rising emotional stakes and a satisfying, hopeful ending." },
  fantasy: { label: "Fantasy (magic, kingdoms, quests)", group: BOOK_GROUPS[2], form: "story", direction: "An adventure fantasy in an original world with its own history, rules of magic and politics: a quest or conflict that grows chapter by chapter, vivid places, loyal companions and a formidable enemy." },
  dragon: { label: "Dragon fantasy", group: BOOK_GROUPS[2], form: "story", direction: "A dragon fantasy: dragons are central to the story (bonded riders, ancient wyrms, hidden eggs, wars in the sky), the world is built around them, and the bond or rivalry between people and dragons drives the plot, with awe and real danger." },
  dark_magic: { label: "Dark fantasy / black magic", group: BOOK_GROUPS[2], form: "story", direction: "A dark fantasy of black magic: forbidden spells, curses, witches and sorcerers, occult rituals and the terrible price that magic demands; an atmosphere of dread and temptation, and moral choices with real costs." },
  paranormal: { label: "Paranormal romance (vampires, witches, shifters)", group: BOOK_GROUPS[2], form: "story", direction: "A paranormal romance: a love story entangled with the supernatural (vampires, witches, shifters, fae or ghosts), a hidden world with its own rules and dangers, forbidden attraction and loyalties torn between two worlds." },
  horror: { label: "Horror / supernatural", group: BOOK_GROUPS[2], form: "story", direction: "Supernatural horror: ghosts, possession, haunted places or creatures; slowly building dread, unsettling details and suspense that grows to a terrifying climax, scares from atmosphere rather than gore." },
  mythology: { label: "Mythological fiction", group: BOOK_GROUPS[2], form: "story", direction: "Mythological fiction: a retelling or a new tale drawn from myths and legends (Indian, Greek, Norse or others), with gods, demons, heroes, curses and prophecies; true to the spirit of the old stories while telling a fresh, gripping one." },
  imaginary: { label: "Imaginary worlds / fairy tale", group: BOOK_GROUPS[2], form: "story", direction: "A fairy tale or imaginary-world story: a wondrous invented place (enchanted forests, talking creatures, hidden realms), a strong sense of wonder, a clear hero's journey and a meaningful ending." },
  scifi: { label: "Science fiction", group: BOOK_GROUPS[2], form: "story", direction: "Science fiction: an imagined future, technology or universe explored through gripping human stakes, a world that feels consistent and plausible, big ideas and a fast-moving plot." },
  mystery: { label: "Mystery / thriller", group: BOOK_GROUPS[2], form: "story", direction: "A mystery thriller: a crime or secret at the centre, clues planted fairly for the reader, red herrings, rising danger, twists, and a surprising but logical reveal near the end." },
  // Novels and humour
  literary: { label: "Literary novel", group: BOOK_GROUPS[3], form: "story", direction: "A literary novel: rich, precise prose, deep and contradictory characters, an inner life as important as the plot, themes that grow chapter by chapter and an ending that resonates." },
  comedy: { label: "Comedy / humour", group: BOOK_GROUPS[3], form: "story", direction: "A comic novel: genuinely funny situations that escalate, witty dialogue, running jokes that pay off, lovable flawed characters and a warm ending; humour from character and situation, never cruel or offensive." },
  crime: { label: "Crime", group: BOOK_GROUPS[3], form: "story", direction: "A crime novel: a crime and the people caught up in it, a detective or investigator with a personal stake, procedure that feels real, moral grey areas and a tense, satisfying resolution." },
  adventure: { label: "Adventure", group: BOOK_GROUPS[3], form: "story", direction: "An adventure novel: a journey or mission into danger, vivid places, physical challenges, narrow escapes, loyal companions and a hero who changes on the way." },
  young_adult: { label: "Young adult", group: BOOK_GROUPS[3], form: "story", direction: "A young adult novel: a teenage main character facing identity, friendship, first love, family and big choices; an honest, immediate voice and stakes that feel huge to them." },
  children: { label: "Children's story", group: BOOK_GROUPS[3], form: "story", direction: "A children's book for ages 6-10: simple, lively sentences, short chapters, friendly characters, gentle humour, a little adventure and a kind message, never frightening or violent." },
  short_stories: { label: "Short-story collection", group: BOOK_GROUPS[3], form: "story", anthology: true, direction: "A collection of original short stories: each chapter is one complete story with its own characters, a strong opening, a turn and an ending that lands; together they share the collection's theme." },
  // Scripts, comics and poetry
  screenplay: { label: "Screenplay (film / web series)", group: BOOK_GROUPS[4], form: "script", direction: "A screenplay in standard format: scene headings (INT./EXT. PLACE - TIME), lean visual action in the present tense, character cues and dialogue that reveals character; every scene turns, and the story moves through clear acts." },
  stage_play: { label: "Stage play", group: BOOK_GROUPS[4], form: "script", direction: "A stage play: acts made of scenes on a stage, short stage directions in the present tense, character names and dialogue that carries the drama, with few settings that can be built on a stage." },
  comic: { label: "Comics / graphic novel", group: BOOK_GROUPS[4], form: "comic", direction: "A comic or graphic novel script: page by page and panel by panel, strong visual storytelling, short punchy dialogue in speech balloons, captions for narration and sound effects, each page ending on a beat that makes the reader turn it." },
  poetry: { label: "Poetry collection", group: BOOK_GROUPS[4], form: "poetry", direction: "A poetry collection: original poems in varied forms (free verse, rhymed, short and long), vivid concrete images, music in the lines and an emotional arc across the parts." },
};

/** A book type's settings; old projects (and unknown keys) are academic monographs. */
export const bookType = (key: string): BookType => BOOK_TYPES[key] || BOOK_TYPES.academic;
export const bookForm = (key: string): BookForm => bookType(key).form;
export const isCreative = (key: string) => bookForm(key) !== "nonfiction";

export type Voice = { label: string; note: string; direction: string; creative?: boolean };

export const VOICES: Record<string, Voice> = {
  ai: { label: "AI-written", note: "Clear, polished and neutral. Adds a \"Use of generative AI\" statement.", direction: "Write in clear, polished, neutral English." },
  researcher: { label: "Researcher", note: "Careful and methodical, claims hedged to the evidence.", direction: "Write as an active academic researcher: methodical and careful, claims hedged to match the evidence (\"suggests\", \"may\"), precise terminology, transparent about limitations, with varied sentence length." },
  professor: { label: "Professor", note: "Authoritative and explanatory, links ideas to first principles.", direction: "Write as a senior professor who teaches and publishes in this field: authoritative but explanatory, connecting ideas to the wider literature and to first principles, with worked examples where they help and a confident, measured tone." },
  expert: { label: "Industry expert", note: "Practical insight and clear recommendations.", direction: "Write as a senior practitioner with many years of hands-on experience: practical insight, critical appraisal of the evidence, precise terms and clear recommendations." },
  student: { label: "Student", note: "Simpler sentences, terms explained, modest tone.", direction: "Write as a capable university student: correct academic English but simpler sentences, terms explained when first used, less jargon, a clear structure and an earnest, modest tone." },
  clinician: { label: "Clinician / practitioner", note: "Focused on real-world decisions and outcomes.", direction: "Write as a practising clinician or professional: focused on practical relevance, patient or user outcomes and real-world decisions, with precise but accessible language." },
  communicator: { label: "Science communicator", note: "Plain words for general readers, never sensational.", direction: "Write for an educated general reader: vivid but accurate, short paragraphs, plain words, analogies where they help, never sensational." },
  historian: { label: "Historian", note: "Narrative history, careful with the record.", direction: "Write as a historian: a compelling narrative of people and events, context and causes explained, interpretations weighed, and careful to say what the record does and doesn't show." },
  journalist: { label: "Journalist", note: "Sharp, factual and story-led.", direction: "Write as an experienced journalist: a strong lead, short clear sentences, concrete detail, people at the centre of the story, facts checked and nothing exaggerated." },
  novelist: { label: "Novelist", note: "Immersive prose, scenes and dialogue.", creative: true, direction: "Write as an accomplished novelist: immersive scenes, natural dialogue, distinct character voices, sensory detail, subtext, varied rhythm and chapter endings that pull the reader on." },
  storyteller: { label: "Storyteller", note: "Warm, classic, told aloud.", creative: true, direction: "Write as a warm, classic storyteller: a confident narrating voice, clear and flowing sentences, a sense of wonder and the rhythm of a tale told aloud." },
  scriptwriter: { label: "Script writer", note: "Visual, lean, dialogue-driven.", creative: true, direction: "Write as a professional script writer: visual, lean action lines, dialogue that is short, sharp and true to each character, subtext over exposition, and scenes that enter late and leave early." },
  comedy: { label: "Comedy writer", note: "Witty, playful, well-timed jokes.", creative: true, direction: "Write as a comedy writer: playful and witty, well-timed jokes and callbacks, comic escalation, funny but kind, and never forced." },
  poet: { label: "Poet", note: "Musical lines and vivid images.", creative: true, direction: "Write as a poet: musical, compressed language, fresh concrete images, careful line breaks and sound, emotion shown rather than stated." },
  children_author: { label: "Children's author", note: "Simple, lively and kind.", creative: true, direction: "Write as a children's author: simple, lively sentences, words a young reader knows, playful sounds and repetition, gentle humour and a warm, kind tone." },
};

export const voiceDirection = (key: string) => (VOICES[key] || VOICES.researcher).direction;

export const NARRATIONS: Record<string, { label: string; direction: string }> = {
  third_close: { label: "Third person, close", direction: "Third-person limited narration in the past tense, staying close to the point-of-view character's thoughts and feelings in each scene." },
  first_person: { label: "First person", direction: "First-person narration in the past tense by the main character, with a distinctive, personal voice." },
  third_omniscient: { label: "Third person, all-knowing storyteller", direction: "Third-person omniscient narration in the past tense, free to move between characters and to describe the wider world, like a classic storyteller." },
  dual_pov: { label: "Alternating viewpoints", direction: "Chapters alternate between the main characters' points of view (close third person, past tense); the first lines of each chapter make clear whose view it is." },
};

// Lite models drop straight double quotes inside JSON strings, leaving dialogue unmarked; curly
// quotes need no escaping, so they survive.
export const DIALOGUE_RULE = "Put every spoken line inside curly quotation marks, “like this,” using the characters “ and ” (never straight \" quotes), and start a new paragraph for each new speaker.";

/** The voice a new book of this kind starts with. */
export function defaultVoice(type: string) {
  const form = bookForm(type);
  if (form === "script" || form === "comic") return "scriptwriter";
  if (form === "poetry") return "poet";
  if (type === "children") return "children_author";
  if (type === "comedy") return "comedy";
  if (form === "story") return "novelist";
  if (type === "history" || type === "biography") return "historian";
  return "professor";
}

/** What a chapter is called in this kind of book ("Chapter 3", "Act 2", "Story 4"...). */
export function chapterLabel(type: string) {
  const t = bookType(type);
  if (t.anthology) return "Story";
  if (type === "stage_play") return "Act";
  if (t.form === "script") return "Part";
  if (t.form === "poetry") return "Part";
  return "Chapter";
}

const NUMBER_WORD = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?";
const LABELLED = new RegExp(`^\\s*(?:chapter|act|part|story|book|section|scene)\\s+(?:\\d{1,3}|(?=[ivx])x{0,3}(?:ix|iv|v?i{0,3})\\b|${NUMBER_WORD})\\s*[:.\\-–—]\\s*(?=\\S)`, "i");

/**
 * A chapter title without a label the model put in front ("Chapter One: The Locked Hearth",
 * "Act I - The Signal"): the layout prints "Chapter 1" above the title itself.
 */
export function bareTitle(title: string) {
  return String(title || "").replace(LABELLED, "").trim();
}

// Length. The author asks for a whole book; each chapter gets its share and is written in parts
// of about PART_WORDS until it reaches it.
export const MIN_BOOK_WORDS = 3000;
export const MAX_BOOK_WORDS = 100_000;
export const MIN_CHAPTERS = 2;
export const MAX_CHAPTERS = 30;
export const PART_WORDS = 1800;
export const MAX_CHAPTER_WORDS = 12_000;
// Comics: pages instead of words; one AI picture per page.
export const MAX_COMIC_PAGES = 40;
export const COMIC_WORDS_PER_PAGE = 120;

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** The words each chapter should have, from the book's total (or the older per-chapter setting). */
export function chapterWords(options: any) {
  const chapters = clamp(Math.round(Number(options?.chapters) || 8), MIN_CHAPTERS, MAX_CHAPTERS);
  if (bookForm(options?.book_type) === "comic") return comicPages(options) * COMIC_WORDS_PER_PAGE;
  const total = Number(options?.total_words);
  if (total > 0) return clamp(Math.round(clamp(total, MIN_BOOK_WORDS, MAX_BOOK_WORDS) / chapters), 500, MAX_CHAPTER_WORDS);
  return clamp(Math.round(Number(options?.words_per_chapter) || 2500), 500, MAX_CHAPTER_WORDS);
}

/** Pages in each chapter of a comic (all chapters together at most MAX_COMIC_PAGES). */
export function comicPages(options: any) {
  const chapters = clamp(Math.round(Number(options?.chapters) || 4), MIN_CHAPTERS, MAX_CHAPTERS);
  const wanted = clamp(Math.round(Number(options?.pages_per_chapter) || 6), 2, 20);
  return Math.max(1, Math.min(wanted, Math.floor(MAX_COMIC_PAGES / chapters)));
}

/** How many sections (non-fiction), scenes, poems or pages a chapter is planned in. */
export function unitsPerChapter(options: any) {
  const form = bookForm(options?.book_type);
  const words = chapterWords(options);
  if (form === "comic") return comicPages(options);
  if (form === "poetry") return clamp(Math.round(words / 200), 3, 30);
  if (form === "script") return clamp(Math.round(words / 800), 2, 16);
  if (form === "story") return clamp(Math.round(words / 1100), 2, 12);
  return clamp(Math.round(words / 750), 3, 16);
}

/** Split `count` units (sections, scenes...) into parts of about PART_WORDS words each. */
export function partsOf(count: number, words: number, form: BookForm = "nonfiction") {
  if (count <= 0) return [];
  // A comic is written 4 pages a call, poems about 8 at a time.
  const wantedParts = form === "comic" ? Math.ceil(count / 4) : form === "poetry" ? Math.ceil(count / 8) : Math.ceil(words / PART_WORDS);
  const parts = clamp(wantedParts, 1, count);
  const out: number[][] = [];
  let start = 0;
  for (let i = 0; i < parts; i += 1) {
    const size = Math.round((count - start) / (parts - i));
    out.push(Array.from({ length: size }, (_, k) => start + k));
    start += size;
  }
  return out.filter((p) => p.length);
}
