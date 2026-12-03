import type { ObjectId } from "mongodb";
import { json, textField, type Route } from "./app";
import { col, now, pack, toObjectId, unpack } from "./db";
import { config, envNumber } from "./env";
import { AppError, ConfigError, RateLimitError, redact } from "./errors";
import { ownsFile, publicFileUrl, storeBuffer, touchFiles } from "./files";
import { publicWork, searchAll, searchDeeper, type Work } from "./research";
import { corpusOf, drawnFigure, freeImage, lookupBook, readJournal, readRepo, readSourceUrl } from "./sources";
import { aiRun, usageForIds, usageJson } from "./usage";
import {
  ARTICLE_TYPES, BOOK_TYPES, VOICES, detailQuestions, fillGaps, finishBook, finishManuscript, outlineBook, planManuscript, researchQueries, deeperQueries, review, revise,
  extendChapter, revisionGroups, sectionWords, suggestFigures, writeChapter, writeManuscriptPart,
} from "./writer";
import { comicArtPrompt, finishStory, outlineStory, writeStoryPart } from "./story";
import { imageModel, makeImage } from "./gemini";
import { MAX_BOOK_WORDS, MAX_CHAPTERS, MIN_BOOK_WORDS, MIN_CHAPTERS, NARRATIONS, bareTitle, bookForm, chapterLabel, chapterWords, partsOf } from "../shared/bookTypes";
import { chaptersFor, termCounts } from "../shared/sourceMatch";
import { CITE, citedIds } from "../shared/render";
import { STYLES, wordsIn } from "../shared/render";
import { checkChart, chartSvg } from "../shared/charts";
import { applyTexts, countPlaceholders, fillPlaceholders, findPlaceholders, guessValues, placeholderKey, placeholderSpots } from "../shared/placeholders";

// Manuscript Writer and Book Writer. The browser drives the writing one step at a time
// (POST /step), so no request runs longer than a lite-model call or two.

const PLAIN = ["user_id", "mode", "status", "title", "created_at", "updated_at", "word_count", "figure_keys", "type_label", "voice", "locked_until"];
const SECTIONS_PER_CALL = 2;
const MAX_TOPUPS = 2; // calls that lengthen a chapter still clearly short after its parts
const ART_PER_STEP = 2; // comic page pictures drawn per step (in parallel)
const MAX_FIGURES = 30;
const MAX_COMIC_FIGURES = 60;
const MAX_SOURCES_CHARS = 80_000;

const PAGE_SIZES: Record<string, [number, number]> = {
  a4: [210, 297], a5: [148, 210], b5: [176, 250], letter: [215.9, 279.4], "6x9": [152.4, 228.6], "5.5x8.5": [139.7, 215.9], "5x8": [127, 203.2], royal: [156, 234], crown: [189, 246],
};
const FONTS = ["Times New Roman", "Georgia", "Garamond", "Palatino Linotype", "Cambria", "Book Antiqua", "Source Serif 4", "Arial"];

const clampNumber = (value: unknown, low: number, high: number, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback;
};
const pick = (value: unknown, allowed: string[] | Record<string, unknown>, fallback: string) => {
  const keys = Array.isArray(allowed) ? allowed : Object.keys(allowed);
  return typeof value === "string" && keys.includes(value) ? value : fallback;
};
const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);

/** A custom page size: both sides given, or 0 x 0 for the chosen standard size. */
function customSize(width: unknown, height: unknown): [number, number] {
  const w = Number(width);
  const h = Number(height);
  if (!(w > 0) || !(h > 0)) return [0, 0];
  // Earlier versions saved "no custom size" as 90 x 120 mm (the smallest allowed): treat that as none.
  if (w === 90 && h === 120) return [0, 0];
  return [Math.min(300, Math.max(90, w)), Math.min(420, Math.max(120, h))];
}

/** Page layout: book name, page size, margins, page numbers... Used by the preview, DOCX and print. */
export function layoutOptions(raw: any, mode: string) {
  const r = raw && typeof raw === "object" ? raw : {};
  const book = mode === "book";
  const [pageWidth, pageHeight] = customSize(r.page_width_mm, r.page_height_mm);
  return {
    page_size: pick(r.page_size, PAGE_SIZES, book ? "6x9" : "a4"),
    page_width_mm: pageWidth, page_height_mm: pageHeight,
    margin_top: clampNumber(r.margin_top, 5, 60, book ? 20 : 25), margin_bottom: clampNumber(r.margin_bottom, 5, 60, book ? 20 : 25),
    margin_inside: clampNumber(r.margin_inside, 5, 60, book ? 22 : 25), margin_outside: clampNumber(r.margin_outside, 5, 60, book ? 16 : 25),
    gutter: clampNumber(r.gutter, 0, 30, 0), mirror_margins: flag(r.mirror_margins, book),
    page_number_start: Math.round(clampNumber(r.page_number_start, 0, 9999, 1)),
    page_number_position: pick(r.page_number_position, ["bottom-center", "bottom-outside", "top-outside", "top-center", "none"], "bottom-center"),
    front_matter_roman: flag(r.front_matter_roman, book),
    font: pick(r.font, FONTS, book ? "Georgia" : "Times New Roman"), font_size: clampNumber(r.font_size, 8, 16, book ? 11 : 12),
    line_spacing: clampNumber(r.line_spacing, 1, 2.5, book ? 1.4 : 2), paragraph_indent: flag(r.paragraph_indent, book),
    chapter_start: pick(r.chapter_start, ["new-page", "odd-page", "continuous"], book ? "odd-page" : "continuous"),
    running_headers: flag(r.running_headers, book), drop_caps: flag(r.drop_caps, false), line_numbers: flag(r.line_numbers, !book),
    title_page: flag(r.title_page, book), copyright_page: flag(r.copyright_page, book), toc: flag(r.toc, book), justify: flag(r.justify, book),
  };
}

function projectOptions(raw: any, mode: string) {
  const r = raw && typeof raw === "object" ? raw : {};
  const topic = String(r.topic || "").split(/\s+/).join(" ").trim().slice(0, 1500);
  if (!topic) throw new ConfigError(mode === "book" ? "Enter the book's topic." : "Enter the manuscript's topic.");
  const text = (key: string, limit: number) => String(r[key] ?? "").trim().slice(0, limit);
  // Answers to the questions asked before writing; unanswered ones are left out of the text.
  const facts = (Array.isArray(r.facts) ? r.facts : []).filter((f: any) => f && typeof f.question === "string" && f.question.trim()).slice(0, 12)
    .map((f: any) => ({ question: f.question.trim().slice(0, 300), answer: String(f.answer ?? "").trim().slice(0, 1000) }));
  const common = {
    topic, brief: String(r.brief || "").trim().slice(0, 4000), voice: pick(r.voice, VOICES, "researcher"), authors: String(r.authors || "").slice(0, 2000),
    style: pick(r.style, STYLES, mode === "book" ? "apa" : "vancouver"), from: String(r.from || "").slice(0, 10), to: String(r.to || "").slice(0, 10),
    layout: layoutOptions(r.layout, mode), affiliation: text("affiliation", 2000), email: text("email", 200), acknowledgements: text("acknowledgements", 2000), facts,
  };
  if (mode === "book") {
    const book = {
      ...common, book_name: String(r.book_name || "").trim().slice(0, 200), subtitle: String(r.subtitle || "").trim().slice(0, 300),
      publisher: String(r.publisher || "").slice(0, 200), edition: String(r.edition || "").slice(0, 60), isbn: String(r.isbn || "").replace(/[^\dXx-]/g, "").slice(0, 20),
      year: String(r.year || new Date().getFullYear()).slice(0, 4), book_type: pick(r.book_type, BOOK_TYPES, "academic"), audience: String(r.audience || "").slice(0, 200),
      chapters: Math.round(clampNumber(r.chapters, MIN_CHAPTERS, MAX_CHAPTERS, 8)),
      // The whole book's length; each chapter gets its share (older clients sent words per chapter).
      total_words: Math.round(clampNumber(r.total_words ?? (Number(r.chapters) || 8) * (Number(r.words_per_chapter) || 2500), MIN_BOOK_WORDS, MAX_BOOK_WORDS, 20_000)),
      narration: pick(r.narration, NARRATIONS, "third_close"), prologue: flag(r.prologue, false), epilogue: flag(r.epilogue, false), cast: flag(r.cast, true),
      pages_per_chapter: Math.round(clampNumber(r.pages_per_chapter, 2, 20, 6)),
      preface: flag(r.preface, true), introduction: flag(r.introduction, false), conclusion: flag(r.conclusion, true), glossary: flag(r.glossary, true),
      learning_objectives: flag(r.learning_objectives, r.book_type === "textbook"), key_points: flag(r.key_points, true), chapter_summary: flag(r.chapter_summary, true),
      review_questions: flag(r.review_questions, r.book_type === "textbook"), case_studies: flag(r.case_studies, false), key_terms: flag(r.key_terms, true),
      references_placement: pick(r.references_placement, ["book", "chapter"], "book"), dedication: String(r.dedication || "").slice(0, 600),
    };
    return { ...book, words_per_chapter: chapterWords(book) };
  }
  return {
    ...common, type: pick(r.type, ARTICLE_TYPES, "original"), length: pick(r.length, ["short", "standard", "long"], "standard"),
    journal_url: typeof r.journal_url === "string" && /^https?:\/\//.test(r.journal_url.trim()) ? r.journal_url.trim().slice(0, 1000) : "",
    figures: pick(r.figures, ["auto", "charts", "free", "none"], "auto"), figure_count: Math.round(clampNumber(r.figure_count, 1, 4, 2)),
    funding: text("funding", 1500), ethics: text("ethics", 1500), conflicts: text("conflicts", 1500), data_availability: text("data_availability", 1500),
    contributions: text("contributions", 1500),
  };
}

/** The author's own material (files, links, notes), within the size budget left (`used` characters taken). */
function cleanSources(raw: unknown, used = 0, max = 12) {
  let total = used;
  const sources: any[] = [];
  for (const s of Array.isArray(raw) ? raw.slice(0, max) : []) {
    if (!s || typeof s !== "object" || typeof s.text !== "string" || !s.text.trim()) continue;
    const text = s.text.slice(0, Math.max(0, Math.min(40_000, MAX_SOURCES_CHARS - total)));
    if (!text) break;
    total += text.length;
    sources.push({ kind: String(s.kind || "text").slice(0, 20), label: String(s.label || "Material").slice(0, 160), text, url: typeof s.url === "string" ? s.url.slice(0, 1000) : "", added_at: now() });
  }
  return sources;
}

const MAX_BOOK_SOURCES = 20;

/** Each chapter's text (for matching sources) and the references each chapter cites. */
function sourceUse(project: any) {
  if (project.mode !== "book" || project.status !== "ready") return { sources: [] as any[], references: {} as Record<string, number[]> };
  const chapters: any[] = project.draft?.chapters || [];
  const texts = chapters.map((c) => [c.title, ...(c.sections || []).flatMap((s: any) => [s.heading, ...(s.paragraphs || [])])].join("\n"));
  const counts = texts.map((t) => termCounts(t));
  const references: Record<string, number[]> = {};
  texts.forEach((text, i) => {
    for (const match of text.matchAll(new RegExp(CITE.source, "g"))) {
      for (const id of citedIds(match[1])) if (!(references[id] || []).includes(i + 1)) references[id] = [...(references[id] || []), i + 1];
    }
  });
  return { sources: (project.sources || []).map((s: any) => chaptersFor(s.text || "", counts)), references };
}

async function owned(userId: ObjectId, id: string) {
  const objectId = toObjectId(id);
  const doc = objectId ? await (await col("manuscripts")).findOne({ _id: objectId, user_id: userId }) : null;
  if (!doc) throw new ConfigError(`That project wasn't found. Projects are deleted ${config.historyDays()} days after their last change.`);
  return unpack(doc);
}

async function save(project: any) {
  project.updated_at = now();
  project.word_count = project.draft ? wordsIn(project.draft) : 0;
  project.figure_keys = (project.figures || []).map((f: any) => f.key).filter(Boolean);
  project.title = project.draft?.title || project.plan?.title || project.title;
  await (await col("manuscripts")).replaceOne({ _id: project._id, user_id: project.user_id }, pack(project, PLAIN));
  await touchFiles(project.figure_keys);
}

/** The calls a chapter is written in. */
function chapterParts(project: any, index: number) {
  const form = bookForm(project.options.book_type);
  const units = project.plan?.chapters?.[index]?.sections?.length || 1;
  return partsOf(units, chapterWords(project.options), form);
}

function totalSteps(project: any) {
  const chapters = project.plan?.chapters?.length || project.options.chapters;
  const parts = project.mode === "book"
    ? (project.plan ? project.plan.chapters.reduce((n: number, _: any, i: number) => n + chapterParts(project, i).length, 0) + (project.topups_total || 0) : chapters)
    : Math.ceil((project.plan?.outline?.length || 6) / SECTIONS_PER_CALL);
  const art = project.mode === "book" && bookForm(project.options.book_type) === "comic" && imageModel()
    ? Math.ceil(((project.figure_plans || []).length || chapters * 4) / ART_PER_STEP) : 0;
  const figures = (project.mode !== "book" && project.options.figures !== "none" ? 1 : 0) + art;
  return (project.options.journal_url ? 1 : 0) + 1 + parts + 1 + figures + Math.max(1, project.gap_rounds || 0);
}

function stepLabel(project: any) {
  const stage = project.stage;
  if (stage === "journal") return "Reading the journal's author guidelines";
  if (stage === "plan") return project.mode === "book" ? "Planning the chapters" : "Planning the manuscript";
  if (stage === "write") {
    if (project.mode === "book") {
      const index = project.cursor || 0;
      const label = chapterLabel(project.options.book_type).toLowerCase();
      const parts = chapterParts(project, index).length;
      const title = bareTitle(project.plan.chapters[index]?.title || "");
      if ((project.part || 0) >= parts) return `Lengthening ${label} ${index + 1} of ${project.plan.chapters.length}: ${title}`;
      return `Writing ${label} ${index + 1} of ${project.plan.chapters.length}${parts > 1 ? ` (step ${(project.part || 0) + 1} of ${parts})` : ""}: ${title}`;
    }
    const outline = project.plan.outline;
    return `Writing ${outline.slice(project.cursor || 0, (project.cursor || 0) + SECTIONS_PER_CALL).map((s: any) => s.heading).join(" and ")}`;
  }
  if (stage === "finish") {
    if (project.mode !== "book") return "Writing the abstract, tables and declarations";
    return bookForm(project.options.book_type) === "nonfiction" ? "Writing the preface, conclusion and glossary" : "Writing the back-cover blurb and the finishing pages";
  }
  if (stage === "figures") {
    if (project.mode === "book") {
      const plans = project.figure_plans || [];
      const at = project.art_cursor || 0;
      return `Drawing the comic's pages ${at + 1}-${Math.min(plans.length, at + ART_PER_STEP)} of ${plans.length}`;
    }
    return "Drawing the figures";
  }
  if (stage === "gaps") return "Checking that no detail is left as a placeholder";
  return "";
}

const GAP_BATCH = 40;
const wordCount = (text: string) => String(text || "").split(/\s+/).filter(Boolean).length;

/**
 * One AI round on the passages that still have placeholders: they are filled from the author's
 * details or rewritten without the missing fact. A rewrite that loses most of a long passage is
 * not taken. Returns how many passages were sent.
 */
async function gapRound(project: any, details = "") {
  const spots = placeholderSpots(project.draft);
  const batch: typeof spots = [];
  let chars = 0;
  for (const spot of spots) {
    if (batch.length >= GAP_BATCH || (batch.length && chars + spot.text.length > 40_000)) break;
    batch.push(spot);
    chars += spot.text.length;
  }
  if (!batch.length) return 0;
  const rewritten = await fillGaps(project, batch.map((s, i) => ({ id: `p${i + 1}`, text: s.text })), details);
  project.draft = applyTexts(project.draft, batch.map((s, i) => {
    const text = rewritten.get(`p${i + 1}`);
    const before = wordCount(s.text);
    return [s.path, text !== undefined && (before < 40 || wordCount(text) >= before * 0.5) ? text : s.text];
  }));
  return batch.length;
}

// --- Revise with AI, a part at a time ---
// A long chapter (or manuscript) can't be rewritten inside one request, so the revision is kept on
// the project (`revising`): the original sections, their groups (writer.revisionGroups), the
// revised sections so far and the notes of what each part changed. Each request revises the next
// group and stores the text as [revised so far, original rest], so the draft is whole after every
// step. Undo goes back to the version from before the revision.

function targetSections(project: any, chapter: number | null): any[] {
  return (chapter === null ? project.draft.sections : project.draft.chapters?.[chapter]?.sections) || [];
}

function setTargetSections(project: any, chapter: number | null, sections: any[]) {
  project.draft = chapter === null
    ? { ...project.draft, sections }
    : { ...project.draft, chapters: project.draft.chapters.map((c: any, i: number) => (i === chapter ? { ...c, sections } : c)) };
}

/** Start a revision (the same request for the same chapter carries on with the one under way). */
export function startRevision(project: any, instruction: string, chapter: number | null) {
  const job = project.revising;
  if (job && job.instruction === instruction && job.chapter === chapter) return;
  const original = targetSections(project, chapter);
  if (!original.length) throw new ConfigError("There is no text to revise here yet.");
  project.previous = { draft: project.draft };
  project.revisions = [...(project.revisions || []).slice(-19), { note: instruction.slice(0, 300), at: now() }];
  project.revising = { chapter, instruction, original, groups: revisionGroups(original), next: 0, done: [], notes: [], locked_until: 0 };
}

const tailOf = (sections: any[], chars = 1200) => sections.flatMap((s: any) => s.paragraphs || []).slice(-3).join("\n").slice(-chars);

/** Revise the next part of the project's revision and save. Another request holding it: no change. */
export async function revisePart(project: any, userId: ObjectId) {
  const job = project.revising;
  if (!job || job.next >= job.groups.length) return;
  if ((job.locked_until || 0) > Date.now()) return;
  job.locked_until = Date.now() + 70_000;
  await save(project);
  const group: number[] = job.groups[job.next];
  const part = { index: job.next, total: job.groups.length, from: group[0], to: group[group.length - 1], of: job.original.length, tail: tailOf(job.done), notes: job.notes };
  let result: any;
  try {
    const [answer, usage] = await aiRun(userId, "manuscript", `Revision${part.total > 1 ? ` (part ${part.index + 1} of ${part.total})` : ""}: ${job.instruction.slice(0, 80)}`,
      () => revise(project, job.instruction, job.chapter, group.map((i) => job.original[i]), part));
    result = answer;
    if (usage) project.usage_ids = [...(project.usage_ids || []), usage.id];
  } catch (error) {
    job.locked_until = 0;
    await save(project);
    throw error;
  }
  job.done = [...job.done, ...result.sections];
  if (result.note) job.notes = [...job.notes, result.note].slice(-8);
  job.next += 1;
  job.locked_until = 0;
  const rest = job.next < job.groups.length ? job.original.slice(job.groups[job.next][0]) : [];
  setTargetSections(project, job.chapter, [...job.done, ...rest]);
  if (job.next >= job.groups.length) {
    const notes = job.notes.join(" ").slice(0, 300);
    if (notes && project.revisions?.length) project.revisions[project.revisions.length - 1].note = notes;
    project.revising = null;
  }
  await save(project);
}

export function projectJson(project: any, origin: string, usage: any[] = []) {
  const figures = (project.figures || []).map((f: any, i: number) => ({ ...f, number: i + 1, image: f.key ? publicFileUrl(origin, f.key, 6) : null }));
  const use = sourceUse(project);
  return {
    id: String(project._id), mode: project.mode, status: project.status, stage: project.stage, title: project.title || "", options: project.options,
    progress: { done: project.steps_done || 0, total: project.status === "ready" ? project.steps_done || 0 : totalSteps(project), label: project.status === "writing" ? stepLabel(project) : "" },
    error: project.error || null, hint: project.hint || null, retry_after: project.status === "failed" ? project.retry_after || null : null, warnings: project.warnings || [],
    sources: (project.sources || []).map((s: any, i: number) => ({
      kind: s.kind, label: s.label, url: s.url || "", chars: (s.text || "").length, preview: String(s.text || "").slice(0, 280),
      added_at: s.added_at ? new Date(s.added_at).toISOString() : null, later: Boolean(s.later), chapters: use.sources[i] || [],
    })),
    reference_use: use.references,
    references: project.references || [], plan: project.plan || null, journal: project.plan?.journal || null, draft: project.draft || null, figures,
    style: project.options.style, review: project.review || null, can_undo: Boolean(project.previous),
    revising: project.revising
      ? { done: project.revising.next, total: project.revising.groups.length, chapter: project.revising.chapter, instruction: project.revising.instruction, busy: (project.revising.locked_until || 0) > Date.now() }
      : null,
    revisions: (project.revisions || []).map((r: any) => ({ note: r.note, at: r.at ? new Date(r.at).toISOString() : null })),
    usage: usage.map(usageJson), word_count: project.word_count || 0, updated_at: new Date(project.updated_at).toISOString(),
  };
}

async function respond(project: any, origin: string) {
  const ids = (project.usage_ids || []).map(toObjectId).filter(Boolean) as ObjectId[];
  return projectJson(project, origin, await usageForIds(project.user_id, ids));
}

/** Add each figure's sentence to the end of its section, with the figure's real number. */
function addMentions(draft: any, placed: [number, any][]) {
  const sections = (draft.sections || []).map((s: any) => ({ ...s, paragraphs: [...s.paragraphs] }));
  for (const [number, plan] of placed) {
    let sentence = String(plan.mention || "").replace(/\bFig(?:ure)?\.?\s*(?:\d+|N|X)\b/g, `Figure ${number}`);
    if (!sentence) continue;
    if (!sentence.includes(`Figure ${number}`)) sentence = `${sentence.replace(/\.$/, "")} (Figure ${number}).`;
    const wanted = String(plan.after || "").toLowerCase().split(/\s+/).join(" ");
    let target = sections.find((s: any) => s.heading.toLowerCase().split(/\s+/).join(" ") === wanted && s.paragraphs.length);
    if (!target) target = [...sections].reverse().find((s: any) => s.paragraphs.length && !/^(conclusions?|summary)\b/i.test(s.heading));
    if (target) {
      target.paragraphs[target.paragraphs.length - 1] = `${target.paragraphs[target.paragraphs.length - 1].trimEnd()} ${sentence.trim()}`;
      plan.after = target.heading;
    }
  }
  return { ...draft, sections };
}

function renumberFigures(draft: any, removed: number) {
  const fix = (text: string) => text.replace(new RegExp(`\\s*\\((?:see )?Fig(?:ure)?\\.?\\s+${removed}\\)`, "g"), "")
    .replace(/\b(Fig(?:ure)?s?\.?)\s+(\d+)\b/g, (whole, label, n) => (Number(n) > removed ? `${label} ${Number(n) - 1}` : whole));
  const sections = (list: any[]) => list.map((s) => ({ ...s, paragraphs: s.paragraphs.map(fix) }));
  return draft.chapters ? { ...draft, chapters: draft.chapters.map((c: any) => ({ ...c, sections: sections(c.sections || []) })) } : { ...draft, sections: sections(draft.sections || []) };
}

async function makeFigure(userId: ObjectId, plan: any, corpus: string, used: Set<string>) {
  if (plan.type === "chart" || plan.type === "diagram") {
    const drawn = drawnFigure(plan, corpus);
    return drawn ? { ...drawn, caption: plan.caption, after: plan.after || "" } : null;
  }
  const image = plan.search ? await freeImage(plan.search, used) : null;
  if (!image) return null;
  const key = await storeBuffer(userId, "image", image.mime, image.data, "figure");
  return { source: "free", key, caption: plan.caption, after: plan.after || "", credit: image.credit, license: image.license, origin: image.origin, width: image.width, height: image.height };
}

/** The chapter's word target was met, or lengthening it was tried enough: warn if short and move on. */
function finishChapter(project: any) {
  const form = bookForm(project.options.book_type);
  const chapter = project.draft.chapters[project.cursor];
  const target = chapterWords(project.options);
  const written = sectionWords(chapter.sections);
  const label = chapterLabel(project.options.book_type);
  if (form !== "comic" && form !== "poetry" && written < target * 0.75) {
    project.warnings = [...(project.warnings || []), `${label} ${project.cursor + 1} has ${written.toLocaleString("en-US")} words (you asked for about ${target.toLocaleString("en-US")}). To lengthen it, open "Revise with AI", choose it and ask: "Expand every scene or section with more detail".`];
  }
  if (form === "comic") {
    // One picture per page, drawn after the whole script is written.
    for (const section of chapter.sections) {
      if (section.art) project.figure_plans = [...(project.figure_plans || []), { type: "art", chapter: project.cursor, after: section.heading, art: section.art, text: section.paragraphs.join(" ").slice(0, 1500) }];
      delete section.art;
    }
  }
  project.cursor += 1;
  project.part = 0;
  project.topups = 0;
  if (project.cursor >= project.plan.chapters.length) project.stage = "finish";
}

/**
 * One call of a book chapter: the next part of its sections (scenes, poems, pages); once all parts
 * are written and the chapter is still clearly short of its share of the book, a call that
 * lengthens it (up to MAX_TOPUPS). Then the next chapter.
 */
export async function writeBookStep(project: any) {
  const index = project.cursor;
  const form = bookForm(project.options.book_type);
  const parts = chapterParts(project, index);
  const part = project.part || 0;
  const target = chapterWords(project.options);
  const chapterPlan = project.plan.chapters[index];
  if (part < parts.length) {
    const last = part === parts.length - 1;
    const current = part ? project.draft.chapters[index] : null;
    const done = current?.sections || [];
    if (form === "nonfiction") {
      const written = await writeChapter(project, index, parts[part], { last, done });
      if (!current) project.draft.chapters[index] = written;
      else {
        current.sections.push(...written.sections);
        if (last) for (const key of ["objectives", "key_points", "summary", "questions", "key_terms", "case_study"]) current[key] = (written as any)[key];
      }
    } else {
      const written = await writeStoryPart(project, index, parts[part], { last, done });
      const chapter = current || { number: index + 1, title: chapterPlan.title, sections: [] as any[], recap: "" };
      chapter.sections.push(...written.sections);
      if (last) chapter.recap = written.recap;
      project.draft.chapters[index] = chapter;
    }
    project.part = part + 1;
    if (project.part < parts.length) return;
  } else {
    const missing = target - sectionWords(project.draft.chapters[index].sections);
    const additions = await extendChapter(project, index, missing);
    const chapter = project.draft.chapters[index];
    for (const [i, paragraphs] of Object.entries(additions)) chapter.sections[Number(i)]?.paragraphs.push(...paragraphs);
    project.topups = (project.topups || 0) + 1;
    project.topups_total = (project.topups_total || 0) + 1;
  }
  const short = form !== "comic" && form !== "poetry" && sectionWords(project.draft.chapters[index].sections) < target * 0.85;
  if (short && (project.topups || 0) < MAX_TOPUPS) return; // The next step lengthens it.
  finishChapter(project);
}

/** Draw the next comic pages' pictures (ART_PER_STEP at a time); a failed one is skipped, never retried. */
async function drawComicPages(project: any) {
  const plans = project.figure_plans || [];
  const at = project.art_cursor || 0;
  const batch = plans.slice(at, at + ART_PER_STEP);
  project.figures = project.figures || [];
  const room = MAX_COMIC_FIGURES - project.figures.length;
  const results = await Promise.allSettled(batch.slice(0, Math.max(0, room)).map(async (plan: any) => {
    const image = await makeImage([{ text: comicArtPrompt(project.plan, project.options, plan.art, plan.text) }], "3:4");
    const key = await storeBuffer(project.user_id, "image", image.mime, image.data, "figure");
    return { source: "ai", key, caption: "", credit: "AI illustration", license: "ai", chapter: plan.chapter, after: plan.after, comic: true };
  }));
  let failed = 0;
  for (const result of results) {
    if (result.status === "fulfilled") project.figures.push(result.value);
    else {
      failed += 1;
      console.warn("A comic page picture failed:", redact(result.reason));
    }
  }
  if (failed) project.art_failed = (project.art_failed || 0) + failed;
  project.art_cursor = at + batch.length;
  if (project.art_cursor >= plans.length || room <= 0) {
    if (project.art_failed) project.warnings = [...(project.warnings || []), `${project.art_failed} comic page picture(s) couldn't be drawn. Use "Figures" to add a picture to those pages.`];
    project.stage = "gaps";
  }
}

/** One step of writing. Returns after one stage. */
async function runStep(project: any, origin: string) {
  const stage = project.stage;
  if (stage === "journal") {
    try {
      const journal = await readJournal(project.options.journal_url);
      project.journal_text = journal.text;
      project.warnings = [...(project.warnings || []), ...journal.warnings];
    } catch (error: any) {
      project.warnings = [...(project.warnings || []), `The journal's site couldn't be read, so general conventions were used: ${error.message}`];
    }
    project.stage = "plan";
    return;
  }
  if (stage === "plan") {
    const creative = project.mode === "book" && bookForm(project.options.book_type) !== "nonfiction";
    project.plan = project.mode === "book" ? (creative ? await outlineStory(project) : await outlineBook(project)) : await planManuscript(project, project.journal_text || "");
    if (project.mode !== "book" && project.plan.journal?.reference_style && !project.options.style_chosen) project.options.style = project.plan.journal.reference_style;
    project.draft = project.mode === "book"
      ? { title: project.plan.title, subtitle: project.plan.subtitle, chapters: [] }
      : { title: project.plan.title, sections: [] };
    project.cursor = 0;
    project.part = 0;
    project.topups = 0;
    project.stage = "write";
    return;
  }
  if (stage === "write") {
    if (project.mode === "book") {
      await writeBookStep(project);
    } else {
      const indices = Array.from({ length: SECTIONS_PER_CALL }, (_, i) => project.cursor + i).filter((i) => i < project.plan.outline.length);
      const sections = await writeManuscriptPart(project, indices);
      project.draft.sections.push(...sections);
      project.cursor += indices.length;
      if (project.cursor >= project.plan.outline.length) project.stage = "finish";
    }
    return;
  }
  if (stage === "finish") {
    if (project.mode === "book") {
      const form = bookForm(project.options.book_type);
      if (form === "nonfiction") Object.assign(project.draft, await finishBook(project));
      else Object.assign(project.draft, await finishStory(project));
      const art = form === "comic" && (project.figure_plans || []).length;
      if (art && !imageModel()) project.warnings = [...(project.warnings || []), "AI pictures are switched off on this server, so the comic has its script but no page pictures."];
      project.art_cursor = 0;
      project.stage = art && imageModel() ? "figures" : "gaps";
    } else {
      const finished = await finishManuscript(project);
      const { figure_plans, ...rest } = finished;
      Object.assign(project.draft, rest);
      project.figure_plans = figure_plans;
      project.stage = project.options.figures === "none" || !figure_plans.length ? "gaps" : "figures";
    }
    return;
  }
  if (stage === "gaps") {
    // The writer is told never to leave placeholders; any it still wrote are filled from the
    // author's details or rewritten without the missing fact (up to 3 rounds, one per step).
    project.draft = fillPlaceholders(project.draft, guessValues(findPlaceholders(project.draft), project.options));
    const unknown = findPlaceholders(project.draft);
    project.gap_labels = [...new Set([...(project.gap_labels || []), ...unknown.map((p) => p.label)])].slice(0, 40);
    if (unknown.length && (project.gap_rounds || 0) < 3) {
      project.gap_rounds = (project.gap_rounds || 0) + 1;
      await gapRound(project);
      if (countPlaceholders(project.draft) && project.gap_rounds < 3) return;
    }
    const left = findPlaceholders(project.draft);
    const leftKeys = new Set(left.map((p) => p.key));
    const without = (project.gap_labels || []).filter((label: string) => !leftKeys.has(placeholderKey(label)));
    if (without.length) {
      project.warnings = [...(project.warnings || []), `These details weren't given, so the text was written without them: ${without.slice(0, 12).join("; ")}. To add one, open "Revise with AI" and say what to add, for example "Add that 120 people took part".`];
    }
    if (left.length) {
      project.warnings = [...(project.warnings || []), `${left.reduce((n, p) => n + p.count, 0)} placeholder(s) are still marked in yellow. Open "Revise with AI" and use "Fill in details" to replace them.`];
    }
    project.stage = "done";
    return;
  }
  if (stage === "figures" && project.mode === "book") {
    await drawComicPages(project);
    return;
  }
  if (stage === "figures") {
    const corpus = corpusOf(project);
    const used = new Set<string>((project.figures || []).map((f: any) => f.origin).filter(Boolean));
    const placed: [number, any][] = [];
    project.figures = project.figures || [];
    for (const plan of project.figure_plans || []) {
      if (project.options.figures === "charts" && plan.type === "image") continue;
      if (project.options.figures === "free" && plan.type !== "image") continue;
      try {
        const figure = await makeFigure(project.user_id, plan, corpus, used);
        if (figure) {
          project.figures.push(figure);
          placed.push([project.figures.length, plan]);
        }
      } catch (error) {
        console.warn("A planned figure failed:", redact(error));
      }
    }
    project.draft = addMentions(project.draft, placed);
    placed.forEach(([n, plan]) => (project.figures[n - 1].after = plan.after));
    const missing = (project.figure_plans || []).length - placed.length;
    if (missing > 0) project.warnings = [...(project.warnings || []), `${missing} planned figure(s) couldn't be made (no free image, or a chart whose numbers aren't stated in the text). Add figures below.`];
    project.stage = "gaps";
  }
}

const isoRange = (value: string) => (/^\d{4}(-\d{2}-\d{2})?$/.test(value || "") ? value : "");

export const routes: Route[] = [
  ["POST", "/api/research", "user", async ({ body, user }) => {
    const data = await body();
    const topic = String(data.topic || "").split(/\s+/).join(" ").trim().slice(0, 1500);
    if (!topic) throw new ConfigError("Enter the topic to research.");
    const range = { from: isoRange(String(data.from || "")), to: isoRange(String(data.to || "")) };
    if (range.from && range.to && range.from > range.to) throw new ConfigError("The start date must be before the end date.");
    const mode = data.mode === "book" ? "book" : "manuscript";
    let queries = [topic.slice(0, 200)];
    let usage = null;
    if (config.geminiKey()) {
      try {
        const [more, run] = await aiRun(user._id, "manuscript", `Research queries: ${topic.slice(0, 80)}`, () => researchQueries(topic, mode));
        queries = [...new Set([topic.slice(0, 200), ...more])];
        usage = run;
      } catch (error) {
        console.warn("Research queries failed, using the topic:", redact(error));
      }
    }
    const works = await searchAll(queries, topic, range, { books: mode === "book" || data.books === true, limit: 100 });
    if (!works.length) throw new ConfigError("Nothing was found for that topic and those dates.", "Try broader words or a wider date range.");
    const doc = { user_id: user._id, created_at: now(), topic, range, works, queries, mode };
    const result = await (await col("research")).insertOne(pack(doc, ["user_id", "created_at"]));
    return { research_id: String(result.insertedId), results: works.map(publicWork), usage };
  }],
  ["POST", "/api/research/:id/deeper", "user", async ({ params, body, user }) => {
    const id = toObjectId(params.id);
    const researchCol = await col("research");
    const found = id ? await researchCol.findOne({ _id: id, user_id: user._id }) : null;
    if (!found) throw new ConfigError("Search again first: research results are kept for a few days.");
    const research = unpack(found);
    const works: Work[] = research.works || [];
    if (works.length >= 400) throw new ConfigError("This list already has 400 titles, the most it can hold.");
    const data = await body();
    const picked = works.filter((w) => (Array.isArray(data.selected) ? data.selected : []).includes(w.id));
    let queries: string[] = [];
    let usage = null;
    if (config.geminiKey()) {
      try {
        [queries, usage] = await aiRun(user._id, "manuscript", `Deeper research: ${research.topic.slice(0, 80)}`,
          () => deeperQueries(research.topic, research.mode, research.queries || [research.topic], picked.map((w) => w.title)));
      } catch (error) {
        console.warn("Deeper queries failed, using the chosen titles:", redact(error));
      }
    }
    if (!queries.length) queries = picked.slice(0, 5).map((w) => w.title.split(/s+/).slice(0, 8).join(" "));
    if (!queries.length) queries = [`${research.topic} systematic review`, `${research.topic} mechanisms`];
    const added = await searchDeeper(works, queries, research.topic, research.range || { from: "", to: "" },
      picked.map((w) => w.doi).filter(Boolean), { books: research.mode === "book" });
    const all = [...works, ...added];
    await researchCol.replaceOne({ _id: found._id }, pack({ ...research, works: all, queries: [...(research.queries || []), ...queries] }, ["user_id", "created_at"]));
    return { research_id: params.id, results: all.map(publicWork), added: added.map((w) => w.id), usage };
  }],
  ["POST", "/api/sources/read", "user", async ({ body }) => {
    const data = await body();
    if (data.book) return lookupBook(String(data.book));
    const url = textField(data, "url") || "";
    return /github\.com\//i.test(url) ? readRepo(url) : readSourceUrl(url);
  }],
  // Before writing: the facts the text will need that only the author knows (asked, never invented).
  ["POST", "/api/writer/questions", "user", async ({ body, user }) => {
    if (!config.geminiKey()) throw new ConfigError("Writing needs the Gemini key on this server.");
    const data = await body();
    const mode = data.mode === "book" ? "book" : "manuscript";
    const options = projectOptions(data.options, mode);
    const [questions, usage] = await aiRun(user._id, "manuscript", `Details to ask: ${options.topic.slice(0, 80)}`,
      () => detailQuestions(mode, options, cleanSources(data.sources)));
    return { questions, usage };
  }],
  ["GET", "/api/manuscripts", "user", async ({ user }) => {
    const docs = await (await col("manuscripts")).find({ user_id: user._id }, { projection: { z: 0 } }).sort({ updated_at: -1 }).limit(60).toArray();
    return { manuscripts: docs.map((d) => ({ id: String(d._id), mode: d.mode, title: d.title || "", status: d.status, type_label: d.type_label, word_count: d.word_count || 0, updated_at: new Date(d.updated_at).toISOString() })),
      keep_days: config.historyDays() };
  }],
  ["POST", "/api/manuscripts", "user", async ({ body, user, origin }) => {
    const data = await body();
    const mode = data.mode === "book" ? "book" : "manuscript";
    const options: any = projectOptions(data.options, mode);
    options.style_chosen = Boolean(data.options?.style_chosen);
    const sources = cleanSources(data.sources);
    let works: Work[] = [];
    const researchId = toObjectId(data.research_id);
    if (researchId) {
      const research = await (await col("research")).findOne({ _id: researchId, user_id: user._id });
      const wanted = new Set(Array.isArray(data.selected) ? data.selected.filter((id: unknown) => typeof id === "string") : []);
      if (research) works = unpack(research).works.filter((w: Work) => wanted.has(w.id!));
    }
    // References the author added themselves (a book by ISBN...) are shown as their own sources.
    const extra = (Array.isArray(data.extra_references) ? data.extra_references : []).slice(0, 20).filter((r: any) => r && typeof r.title === "string")
      .map((r: any) => ({ ...r, own: true }));
    const references = [...works, ...extra].slice(0, 120).map((ref: any, i: number) => ({ ...ref, id: `R${i + 1}` }));
    // Novels, scripts, poetry and comics are written from the idea alone; non-fiction needs evidence.
    const creative = mode === "book" && bookForm(options.book_type) !== "nonfiction";
    if (!creative && !references.length && !sources.length && !options.brief) throw new ConfigError("Select some research titles or add proof material first.");
    const project: any = {
      user_id: user._id, mode, status: "writing", stage: options.journal_url && mode !== "book" ? "journal" : "plan", steps_done: 0, title: options.book_name || options.topic.slice(0, 120),
      type_label: mode === "book" ? "Book" : ARTICLE_TYPES[options.type].label, voice: options.voice, options, sources, references, warnings: [], usage_ids: [],
      revisions: [], created_at: now(), updated_at: now(), locked_until: new Date(0), figures: [],
    };
    const result = await (await col("manuscripts")).insertOne(pack(project, PLAIN));
    project._id = result.insertedId;
    return json(await respond(project, origin), 201);
  }],
  ["GET", "/api/manuscript/:id", "user", async ({ params, user, origin }) => respond(await owned(user._id, params.id), origin)],
  ["POST", "/api/manuscript/:id/step", "user", async ({ params, user, origin }) => {
    const projects = await col("manuscripts");
    const id = toObjectId(params.id);
    const claimed = id ? await projects.findOneAndUpdate({ _id: id, user_id: user._id, status: { $in: ["writing", "failed"] }, locked_until: { $lt: new Date() } },
      { $set: { locked_until: new Date(Date.now() + 58_000), status: "writing" } }, { returnDocument: "after" }) : null;
    if (!claimed) return respond(await owned(user._id, params.id), origin);
    const project = unpack(claimed);
    project.error = null;
    project.hint = null;
    project.retry_after = null;
    try {
      const [, usage] = await aiRun(user._id, "manuscript", `${project.mode === "book" ? "Book" : "Manuscript"}: ${stepLabel(project) || project.stage}`.slice(0, 200), () => runStep(project, origin));
      if (usage) project.usage_ids = [...(project.usage_ids || []), usage.id];
      project.steps_done = (project.steps_done || 0) + 1;
      if (project.stage === "done") {
        project.status = "ready";
        project.revisions = [{ note: "First draft", at: now() }];
      }
    } catch (error: any) {
      project.status = "failed";
      project.error = error instanceof AppError ? error.message : "Something went wrong while writing.";
      project.hint = error instanceof AppError ? error.hint : "Try again: writing continues from where it stopped.";
      // The free per-minute limit renews by itself: the browser waits this long, then carries on.
      if (error instanceof RateLimitError && !error.perDay) project.retry_after = error.retryAfter;
      if (!(error instanceof AppError)) console.error("Writing step crashed:", redact(error?.stack || error));
    }
    project.locked_until = new Date(0);
    await save(project);
    return respond(project, origin);
  }],
  ["PUT", "/api/manuscript/:id", "user", async ({ params, body, user, origin }) => {
    const project = await owned(user._id, params.id);
    if (project.status === "writing") throw new ConfigError("Wait until writing finishes.");
    const data = await body();
    if (data.draft && typeof data.draft === "object") {
      const size = JSON.stringify(data.draft).length;
      if (size > 3_000_000) throw new ConfigError("The text is too long to save.");
      project.draft = data.draft;
    }
    if (data.layout) project.options.layout = layoutOptions(data.layout, project.mode);
    if (typeof data.style === "string" && data.style in STYLES) project.options.style = data.style;
    for (const key of ["book_name", "subtitle", "authors", "publisher", "edition", "isbn", "year", "dedication", "affiliation", "email"]) {
      if (typeof data[key] === "string") project.options[key] = data[key].slice(0, ["authors", "dedication", "affiliation"].includes(key) ? 2000 : 300);
    }
    if (Array.isArray(data.figures)) {
      // Captions and placement edited by the author; images and drawings stay as they were.
      project.figures = (project.figures || []).map((f: any, i: number) => ({ ...f, caption: String(data.figures[i]?.caption ?? f.caption).slice(0, 600),
        after: String(data.figures[i]?.after ?? f.after ?? "").slice(0, 200), chapter: Number.isInteger(data.figures[i]?.chapter) ? data.figures[i].chapter : f.chapter }));
    }
    await save(project);
    return respond(project, origin);
  }],
  // Revise with AI starts a revision and does its first part; the browser asks for the next part
  // (/revise/next) while `revising` is set. Asking again with the same request carries on with it.
  ["POST", "/api/manuscript/:id/revise", "user", async ({ params, body, user, origin }) => {
    const project = await owned(user._id, params.id);
    if (project.status !== "ready" || !project.draft) throw new ConfigError("Wait until the first draft is written.");
    const data = await body();
    const instruction = String(data.instruction || "").split(/\s+/).join(" ").trim().slice(0, 2000);
    if (!instruction) throw new ConfigError('Describe the change you want, for example "add a section on limitations".');
    const chapter = project.mode === "book" ? Math.round(clampNumber(data.chapter, 0, (project.draft.chapters || []).length - 1, 0)) : null;
    startRevision(project, instruction, chapter);
    await revisePart(project, user._id);
    return respond(project, origin);
  }],
  ["POST", "/api/manuscript/:id/revise/next", "user", async ({ params, user, origin }) => {
    const project = await owned(user._id, params.id);
    if (project.revising) await revisePart(project, user._id);
    return respond(project, origin);
  }],
  // Fill in details: the author's values replace placeholders everywhere, then one AI round fills
  // the rest from the author's details (and `details`, in their own words) or writes them out.
  // The browser calls again while placeholders are left and their number drops.
  ["POST", "/api/manuscript/:id/fill", "user", async ({ params, body, user, origin }) => {
    const project = await owned(user._id, params.id);
    if (project.status !== "ready" || !project.draft) throw new ConfigError("Wait until the first draft is written.");
    const data = await body();
    if (data.draft && typeof data.draft === "object") {
      if (JSON.stringify(data.draft).length > 3_000_000) throw new ConfigError("The text is too long to save.");
      project.draft = data.draft;
    }
    const before = project.draft;
    const values: Record<string, string> = {};
    for (const [key, value] of Object.entries(data.values && typeof data.values === "object" ? data.values : {}).slice(0, 200)) {
      if (typeof value === "string" && value.trim()) values[placeholderKey(key).slice(0, 200)] = value.trim().slice(0, 1000);
    }
    project.draft = fillPlaceholders(project.draft, values);
    const details = typeof data.details === "string" ? data.details.slice(0, 3000) : "";
    if (data.ai !== false && placeholderSpots(project.draft).length) {
      const [, usage] = await aiRun(user._id, "manuscript", `Fill in details: ${String(project.title || "").slice(0, 80)}`, () => gapRound(project, details));
      if (usage) project.usage_ids = [...(project.usage_ids || []), usage.id];
    }
    // A follow-up round ("again") keeps the version from before the first round for Undo.
    if (!data.again || !project.previous) {
      project.previous = { draft: before };
      project.revisions = [...(project.revisions || []).slice(-19), { note: "Filled in details", at: now() }];
    }
    await save(project);
    return { ...(await respond(project, origin)), placeholders_left: countPlaceholders(project.draft) };
  }],
  ["POST", "/api/manuscript/:id/undo", "user", async ({ params, user, origin }) => {
    const project = await owned(user._id, params.id);
    if (!project.previous) throw new ConfigError("There is no earlier version to go back to.");
    project.draft = project.previous.draft;
    project.previous = null;
    project.revising = null;
    project.revisions = (project.revisions || []).slice(0, -1);
    await save(project);
    return respond(project, origin);
  }],
  ["POST", "/api/manuscript/:id/review", "user", async ({ params, user, origin }) => {
    const project = await owned(user._id, params.id);
    if (!project.draft) throw new ConfigError("Write the draft first.");
    const [result, usage] = await aiRun(user._id, "manuscript", `Quality review: ${project.title.slice(0, 80)}`, () => review(project));
    project.review = { ...result, at: now() };
    if (usage) project.usage_ids = [...(project.usage_ids || []), usage.id];
    await save(project);
    return respond(project, origin);
  }],
  ["POST", "/api/manuscript/:id/figures", "user", async ({ params, body, user, origin }) => {
    const project = await owned(user._id, params.id);
    if (!project.draft) throw new ConfigError("Write the draft first.");
    if ((project.figures || []).length >= (bookForm(project.options?.book_type) === "comic" ? MAX_COMIC_FIGURES : MAX_FIGURES)) throw new ConfigError("This project already has the most figures allowed.");
    const data = await body();
    const caption = String(data.caption || "").split(/\s+/).join(" ").slice(0, 600);
    const after = String(data.after || "").slice(0, 200);
    const chapter = Number.isInteger(data.chapter) ? data.chapter : null;
    let figure: any = null;
    let usage: any = null;
    if (data.source === "data") {
      const spec = checkChart(data.spec, null);
      figure = { source: "data", svg: chartSvg(spec), spec, credit: String(data.credit || "Drawn from the authors' data.").slice(0, 300), width: 760, height: 480 };
    } else if (data.source === "upload") {
      if (!(await ownsFile(user._id, data.key))) throw new ConfigError("Upload the image first.");
      const credit = String(data.credit || "").trim().slice(0, 300);
      if (!credit) throw new ConfigError('Say where the image comes from and its licence, for example "Photo by the authors".');
      figure = { source: "upload", key: data.key, credit, license: "own" };
    } else if (data.source === "free") {
      const description = String(data.description || "").trim().slice(0, 300);
      if (!description) throw new ConfigError("Describe what the image should show.");
      figure = await makeFigure(user._id, { type: "image", search: description, caption: caption || description, after }, "", new Set((project.figures || []).map((f: any) => f.origin)));
      if (!figure) throw new ConfigError("No openly licensed image was found for that.", "Try other words: what the picture shows.");
    } else {
      const description = String(data.description || "").trim().slice(0, 300);
      if (!description) throw new ConfigError("Describe what the chart or diagram should show.");
      const [plans, run] = await aiRun(user._id, "manuscript", `Figure: ${description.slice(0, 80)}`, () => suggestFigures(
        project.mode === "book" ? { ...project, draft: { title: project.draft.title, sections: project.draft.chapters?.[chapter ?? 0]?.sections || [] } } : project, 1, `${description} (as a ${data.source === "chart" ? "chart" : "diagram"})`));
      usage = run;
      const plan = { ...plans[0], type: data.source === "chart" ? "chart" : "diagram" };
      figure = drawnFigure(plan, corpusOf(project)) || (plan.diagram ? drawnFigure({ ...plan, type: "diagram" }, "") : null);
      if (!figure) throw new ConfigError("That figure couldn't be drawn.", "Charts need numbers stated in the text. Try a diagram, or add a chart from your own data.");
      if (!caption) figure.caption = plan.caption;
      if (project.mode !== "book" && plan.mention) project.draft = addMentions(project.draft, [[(project.figures || []).length + 1, { ...plan, after: after || plan.after }]]);
      figure.after = after || plan.after;
    }
    figure.caption = caption || figure.caption || "";
    figure.after = figure.after || after;
    if (chapter !== null) figure.chapter = chapter;
    project.figures = [...(project.figures || []), figure];
    if (usage) project.usage_ids = [...(project.usage_ids || []), usage.id];
    await save(project);
    return json(await respond(project, origin), 201);
  }],
  ["DELETE", "/api/manuscript/:id/figures/:n", "user", async ({ params, user, origin }) => {
    const project = await owned(user._id, params.id);
    const index = Number(params.n) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= (project.figures || []).length) throw new ConfigError("That figure wasn't found.");
    project.figures.splice(index, 1);
    project.draft = renumberFigures(project.draft, index + 1);
    await save(project);
    return respond(project, origin);
  }],
  // The Sources tab: the author adds their own material to a written project (a file read in the
  // browser, a link read with /api/sources/read, or notes). AI revisions and fills use it from then
  // on, best-matching first.
  ["POST", "/api/manuscript/:id/sources", "user", async ({ params, body, user, origin }) => {
    const project = await owned(user._id, params.id);
    if (project.status === "writing") throw new ConfigError("Wait until writing finishes.");
    const existing: any[] = project.sources || [];
    if (existing.length >= MAX_BOOK_SOURCES) throw new ConfigError(`This project already has ${MAX_BOOK_SOURCES} sources.`, "Remove one you no longer need first.");
    const used = existing.reduce((n, s) => n + String(s.text || "").length, 0);
    const [added] = cleanSources([await body()], used, 1);
    if (!added) {
      throw new ConfigError(used >= MAX_SOURCES_CHARS ? "The project's sources already hold the most text allowed." : "That source has no text to use.",
        used >= MAX_SOURCES_CHARS ? "Remove a source you no longer need first." : "Paste the text, or choose a file with selectable text.");
    }
    project.sources = [...existing, { ...added, later: true }];
    await save(project);
    return json(await respond(project, origin), 201);
  }],
  ["DELETE", "/api/manuscript/:id/sources/:n", "user", async ({ params, user, origin }) => {
    const project = await owned(user._id, params.id);
    if (project.status === "writing") throw new ConfigError("Wait until writing finishes.");
    const index = Number(params.n);
    if (!Number.isInteger(index) || index < 0 || index >= (project.sources || []).length) throw new ConfigError("That source wasn't found.");
    project.sources.splice(index, 1);
    await save(project);
    return respond(project, origin);
  }],
  ["DELETE", "/api/manuscript/:id", "user", async ({ params, user }) => {
    const project = await owned(user._id, params.id);
    const { deleteFiles } = await import("./files");
    await deleteFiles(project.figure_keys || []);
    await (await col("manuscripts")).deleteOne({ _id: project._id, user_id: user._id });
    return { deleted: true };
  }],
];
