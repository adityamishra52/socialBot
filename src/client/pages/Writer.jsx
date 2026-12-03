import { useEffect, useMemo, useRef, useState } from "react";
import { api, uploadImage } from "../api.js";
import { CostCard, ErrorNote, MANUSCRIPT_OPEN_KEY, SuccessNote, announceTask } from "../shared.jsx";
import { Icon, PageHeader } from "../ui.jsx";
import { readProofFile } from "../lib/readfiles.js";
import { FONTS, PAGE_SIZES, STYLES, pageSize } from "../lib/layout.js";
import Preview, { printPages } from "../lib/Preview.jsx";
import SharePanel from "../lib/SharePanel.jsx";
import EbookPanel from "../lib/EbookPanel.jsx";
import { exportDocx, downloadBlob } from "../lib/exportDocx.js";
import { toBibtex, toRis } from "../../shared/render.ts";
import { fillPlaceholders, findPlaceholders, guessValues, mapStrings, textsOf, wrongAboutPlaceholders } from "../../shared/placeholders.ts";
import { chartSvg, checkChart, sourceDataCsv, suggestCharts } from "../../shared/charts.ts";
import { readRows } from "../../shared/sheets.ts";
import {
  BOOK_GROUPS, BOOK_TYPES, MAX_BOOK_WORDS, MAX_CHAPTERS, MAX_COMIC_PAGES, MIN_BOOK_WORDS, MIN_CHAPTERS, NARRATIONS, VOICES as VOICE_LIST,
  bareTitle, bookForm, chapterLabel, chapterWords, comicPages, defaultVoice, partsOf, unitsPerChapter,
} from "../../shared/bookTypes.ts";
import { needsBrowserPdf } from "../lib/publishKit.js";
import { figureBytes } from "../lib/images.js";

// Manuscript & Book Writer. Choose a manuscript or a book, give the topic, add proof material,
// research published work between two dates (up to 100 titles to pick from), choose a writing
// voice and the page layout, and the AI writes it step by step. Then edit on the left while the
// laid-out pages update on the right, and download Word or print to PDF.

// Kinds of book, voices and narration are shared with the server (shared/bookTypes.ts).
const VOICES = Object.entries(VOICE_LIST).map(([key, v]) => [key, v.label, v.note, Boolean(v.creative)]);
const ARTICLE_TYPES = {
  original: "Original research article", review: "Review article", systematic_review: "Systematic review / meta-analysis", mini_review: "Mini review",
  case_report: "Case report", short_communication: "Short communication", commentary: "Commentary / perspective", editorial: "Editorial",
  letter: "Letter to the editor", software: "Software / methods paper", study_protocol: "Study protocol", thesis_chapter: "Thesis chapter",
};
const FORM_NOTES = {
  story: "Written from your idea and notes as a story: planned characters and chapter beats, then each chapter scene by scene. No research or citations.",
  script: "Written in script format: scene headings, action, character names and dialogue. No research or citations.",
  poetry: "A collection of original poems in parts, with line breaks kept. No research or citations.",
  comic: "A comic script page by page and panel by panel, with one AI picture per page (the words are typeset, so they are always spelled right). No research or citations.",
};
const STEPS = ["Type", "Topic & details", "Proof material", "Research", "Your details", "Voice & layout"];
const VOICE_STEP = STEPS.length - 1;
const RESEARCH_MESSAGES = ["Researching…", "Searching published work…", "Reading abstracts…", "Removing duplicates…", "Ranking by relevance…"];
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const defaultLayout = (mode) => (mode === "book"
  ? { page_size: "6x9", margin_top: 20, margin_bottom: 20, margin_inside: 22, margin_outside: 16, gutter: 0, mirror_margins: true, page_number_start: 1, page_number_position: "bottom-outside",
    front_matter_roman: true, font: "Georgia", font_size: 11, line_spacing: 1.4, paragraph_indent: true, chapter_start: "odd-page", running_headers: true, drop_caps: true,
    line_numbers: false, title_page: true, copyright_page: true, toc: true, justify: true }
  : { page_size: "a4", margin_top: 25, margin_bottom: 25, margin_inside: 25, margin_outside: 25, gutter: 0, mirror_margins: false, page_number_start: 1, page_number_position: "bottom-center",
    front_matter_roman: false, font: "Times New Roman", font_size: 12, line_spacing: 2, paragraph_indent: false, chapter_start: "continuous", running_headers: false, drop_caps: false,
    line_numbers: true, title_page: false, copyright_page: false, toc: false, justify: false });

const blankOptions = (mode) => ({
  topic: "", brief: "", voice: "researcher", authors: "", style: mode === "book" ? "apa" : "vancouver", from: "", to: "", layout: defaultLayout(mode),
  affiliation: "", email: "", acknowledgements: "", facts: [],
  ...(mode === "book"
    ? { book_name: "", subtitle: "", publisher: "", edition: "", isbn: "", year: String(new Date().getFullYear()), book_type: "academic", audience: "", chapters: 8, total_words: 20000,
      narration: "third_close", prologue: false, epilogue: false, cast: true, pages_per_chapter: 6,
      preface: true, introduction: false, conclusion: true, glossary: true, learning_objectives: false, key_points: true, chapter_summary: true, review_questions: false,
      case_studies: false, key_terms: true, references_placement: "book", dedication: "" }
    : { type: "original", length: "standard", journal_url: "", figures: "auto", figure_count: 2, funding: "", ethics: "", conflicts: "", data_availability: "", contributions: "" }),
});

function Toggle({ label, checked, onChange, note }) {
  return (
    <label className="check">
      <input type="checkbox" checked={Boolean(checked)} onChange={(e) => onChange(e.target.checked)} /> {label}
      {note && <span className="muted-text"> · {note}</span>}
    </label>
  );
}

function NumberField({ label, value, onChange, min, max, step = 1, suffix }) {
  return (
    <label className="wr-num">
      <span>{label}</span>
      <span className="wr-num-row">
        <input type="number" value={value} min={min} max={max} step={step} onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))} />
        {suffix && <small>{suffix}</small>}
      </span>
    </label>
  );
}

export function LayoutPanel({ mode, layout, onChange }) {
  const set = (patch) => onChange({ ...layout, ...patch });
  // A custom size is a width and height of its own; 90 × 120 mm is what an old bug saved for "none".
  const custom = layout.page_width_mm > 0 && layout.page_height_mm > 0 && !(layout.page_width_mm === 90 && layout.page_height_mm === 120);
  const [presetWidth, presetHeight] = (PAGE_SIZES[layout.page_size] || PAGE_SIZES.a4).slice(1);
  return (
    <div className="wr-layout">
      <div className="two-col">
        <label>Page size
          <select value={custom ? "custom" : layout.page_size} onChange={(e) => set(e.target.value === "custom"
            ? { page_width_mm: presetWidth, page_height_mm: presetHeight } : { page_size: e.target.value, page_width_mm: 0, page_height_mm: 0 })}>
            {Object.entries(PAGE_SIZES).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
            <option value="custom">Custom size…</option>
          </select>
        </label>
        <label>Page numbers
          <select value={layout.page_number_position} onChange={(e) => set({ page_number_position: e.target.value })}>
            <option value="bottom-center">Bottom, centre</option><option value="bottom-outside">Bottom, outside corner</option>
            <option value="top-outside">Top, outside corner</option><option value="top-center">Top, centre</option><option value="none">No page numbers</option>
          </select>
        </label>
      </div>
      <div className="wr-grid4">
        {custom && (
          <>
            <NumberField label="Page width" value={layout.page_width_mm || ""} min={90} max={300} suffix="mm" onChange={(v) => set({ page_width_mm: v || presetWidth })} />
            <NumberField label="Page height" value={layout.page_height_mm || ""} min={120} max={420} suffix="mm" onChange={(v) => set({ page_height_mm: v || presetHeight })} />
          </>
        )}
        <NumberField label="Page numbers start at" value={layout.page_number_start} min={0} max={9999} onChange={(v) => set({ page_number_start: Number(v) || 0 })} />
        <NumberField label="Font size" value={layout.font_size} min={8} max={16} step={0.5} suffix="pt" onChange={(v) => set({ font_size: v })} />
        <NumberField label="Top margin" value={layout.margin_top} min={5} max={60} suffix="mm" onChange={(v) => set({ margin_top: v })} />
        <NumberField label="Bottom margin" value={layout.margin_bottom} min={5} max={60} suffix="mm" onChange={(v) => set({ margin_bottom: v })} />
        <NumberField label={layout.mirror_margins ? "Inside margin" : "Left margin"} value={layout.margin_inside} min={5} max={60} suffix="mm" onChange={(v) => set({ margin_inside: v })} />
        <NumberField label={layout.mirror_margins ? "Outside margin" : "Right margin"} value={layout.margin_outside} min={5} max={60} suffix="mm" onChange={(v) => set({ margin_outside: v })} />
        <NumberField label="Gutter (binding)" value={layout.gutter} min={0} max={30} suffix="mm" onChange={(v) => set({ gutter: v })} />
        <NumberField label="Line spacing" value={layout.line_spacing} min={1} max={2.5} step={0.05} onChange={(v) => set({ line_spacing: v })} />
        <label className="wr-num"><span>Font</span>
          <select value={layout.font} onChange={(e) => set({ font: e.target.value })}>{FONTS.map((f) => <option key={f}>{f}</option>)}</select>
        </label>
        {mode === "book" && (
          <label className="wr-num"><span>Chapters start</span>
            <select value={layout.chapter_start} onChange={(e) => set({ chapter_start: e.target.value })}>
              <option value="odd-page">On a right-hand (odd) page</option><option value="new-page">On a new page</option><option value="continuous">Straight after</option>
            </select>
          </label>
        )}
      </div>
      <div className="wr-toggles">
        <Toggle label="Mirror margins (facing pages)" checked={layout.mirror_margins} onChange={(v) => set({ mirror_margins: v })} />
        <Toggle label="Justify text" checked={layout.justify} onChange={(v) => set({ justify: v })} />
        <Toggle label="Indent paragraphs" checked={layout.paragraph_indent} onChange={(v) => set({ paragraph_indent: v })} />
        {mode === "book" ? (
          <>
            <Toggle label="Title page" checked={layout.title_page} onChange={(v) => set({ title_page: v })} />
            <Toggle label="Copyright page" checked={layout.copyright_page} onChange={(v) => set({ copyright_page: v })} />
            <Toggle label="Table of contents" checked={layout.toc} onChange={(v) => set({ toc: v })} />
            <Toggle label="Roman numerals for front matter" checked={layout.front_matter_roman} onChange={(v) => set({ front_matter_roman: v })} />
            <Toggle label="Running headers" checked={layout.running_headers} onChange={(v) => set({ running_headers: v })} />
            <Toggle label="Drop capital at chapter start" checked={layout.drop_caps} onChange={(v) => set({ drop_caps: v })} />
          </>
        ) : <Toggle label="Line numbers in Word (for reviewers)" checked={layout.line_numbers} onChange={(v) => set({ line_numbers: v })} />}
      </div>
    </div>
  );
}

// --- Research ---

function Research({ mode, topic, from, to, onRange, state, setState }) {
  const [message, setMessage] = useState(0);
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState(null);
  useEffect(() => {
    if (!state.busy) return undefined;
    const timer = setInterval(() => setMessage((m) => (m + 1) % RESEARCH_MESSAGES.length), 2200);
    return () => clearInterval(timer);
  }, [state.busy]);
  async function search() {
    setState({ ...state, busy: true, error: null });
    try {
      const data = await api("/api/research", { method: "POST", json: { topic, from, to, mode } });
      setState({ busy: false, error: null, id: data.research_id, results: data.results, selected: data.results.slice(0, 25).map((r) => r.id), usage: data.usage });
    } catch (failure) {
      setState({ ...state, busy: false, error: failure });
    }
  }
  async function deeper() {
    setState({ ...state, deeper: true, error: null, notice: "" });
    try {
      const data = await api(`/api/research/${state.id}/deeper`, { method: "POST", json: { selected: state.selected } });
      setState({
        ...state, deeper: false, error: null, results: data.results, added: [...(state.added || []), ...data.added],
        usage: data.usage || state.usage,
        notice: data.added.length ? `${data.added.length} more titles found and marked New at the top of the list. Tick the ones you want.` : "No new titles were found. Try a wider date range or other words in the topic.",
      });
    } catch (failure) {
      setState({ ...state, deeper: false, error: failure });
    }
  }
  const isNew = (id) => (state.added || []).includes(id);
  const shown = (state.results || []).filter((r) => !filter.trim() || `${r.title} ${r.authors} ${r.venue}`.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => Number(isNew(b.id)) - Number(isNew(a.id)));
  const toggle = (id) => setState({ ...state, selected: state.selected.includes(id) ? state.selected.filter((x) => x !== id) : [...state.selected, id] });
  // With a filter typed, these act on the titles shown; without one, on all of them.
  const shownIds = shown.map((r) => r.id);
  const allShownSelected = shownIds.length > 0 && shownIds.every((id) => (state.selected || []).includes(id));
  const someShownSelected = shownIds.some((id) => (state.selected || []).includes(id));
  const selectAll = () => setState({ ...state, selected: [...new Set([...(state.selected || []), ...shownIds])] });
  const unselectAll = () => setState({ ...state, selected: (state.selected || []).filter((id) => !shownIds.includes(id)) });
  return (
    <div>
      <p className="lead">Search free scholarly sources for published work on your topic. Pick the titles to cite: references are built only from these real records.</p>
      <div className="wr-grid4">
        <label className="wr-num"><span>Published from</span><input type="date" value={from} onChange={(e) => onRange({ from: e.target.value })} /></label>
        <label className="wr-num"><span>Published to</span><input type="date" value={to} onChange={(e) => onRange({ to: e.target.value })} /></label>
        <div className="wr-quick">
          {[["Last 5 years", 5], ["Last 10 years", 10], ["Any time", 0]].map(([label, years]) => (
            <button key={label} type="button" className="chip" onClick={() => onRange(years ? { from: `${new Date().getFullYear() - years}-01-01`, to: new Date().toISOString().slice(0, 10) } : { from: "", to: "" })}>{label}</button>
          ))}
        </div>
      </div>
      <div className="actions">
        <button className={state.results ? "" : "accent"} onClick={search} disabled={state.busy || state.deeper || !topic.trim()}>
          <Icon name="globe" /> {state.busy ? RESEARCH_MESSAGES[message] : state.results ? "Search again" : "Search online"}
        </button>
        {state.results && (
          <button className="accent" onClick={deeper} disabled={state.busy || state.deeper}
            title="Searches again with more specific queries, and follows the citations of the titles you ticked">
            <Icon name="sparkles" /> {state.deeper ? "Researching deeper…" : "Research deeper"}
          </button>
        )}
      </div>
      {(state.busy || state.deeper) && <div className="wr-researching"><span className="job-orb" aria-hidden="true" /> {state.deeper ? "Researching deeper: more specific searches and the citations of your chosen titles…" : RESEARCH_MESSAGES[message]}</div>}
      {state.results && !state.busy && !state.deeper && !state.notice && (
        <p className="field-note">Tick the most relevant titles, then use <strong>Research deeper</strong> to find more like them: it runs more specific searches and follows what those papers cite and what cites them.</p>
      )}
      {state.notice && <p className="note">{state.notice}</p>}
      <ErrorNote error={state.error} />
      {state.results && (
        <div className="wr-results">
          <div className="wr-results-head">
            <label className="wr-select-all">
              <input type="checkbox" aria-label={allShownSelected ? "Unselect all titles" : "Select all titles"}
                checked={allShownSelected} ref={(el) => { if (el) el.indeterminate = someShownSelected && !allShownSelected; }}
                onChange={() => (allShownSelected ? unselectAll() : selectAll())} />
              <strong>{state.selected.length} of {state.results.length} selected</strong>
            </label>
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter the list" aria-label="Filter the results" />
            <button type="button" className="small" onClick={selectAll} disabled={allShownSelected}>
              {filter.trim() ? `Select all ${shown.length} shown` : "Select all"}
            </button>
            <button type="button" className="small" onClick={unselectAll} disabled={!someShownSelected}>
              {filter.trim() ? "Unselect shown" : "Unselect all"}
            </button>
          </div>
          <ol className="wr-result-list">
            {shown.map((r) => (
              <li key={r.id} className={state.selected.includes(r.id) ? "on" : ""}>
                <label className="wr-result">
                  <input type="checkbox" checked={state.selected.includes(r.id)} onChange={() => toggle(r.id)} />
                  <span>
                    <strong>{r.title}</strong>
                    <span className="muted-text">{[r.authors, r.year, r.venue].filter(Boolean).join(" · ")}</span>
                    <span className="wr-tags">
                      {isNew(r.id) && <span className="badge brand">New</span>}
                      {r.kind === "book" && <span className="badge muted">Book</span>}
                      {r.kind === "preprint" && <span className="badge warn">Preprint</span>}
                      {r.open_access && <span className="badge good">Open access</span>}
                      {r.citations > 0 && <span className="badge muted">Cited {r.citations}×</span>}
                      {r.abstract && <button type="button" className="link-button" onClick={(e) => { e.preventDefault(); setOpen(open === r.id ? null : r.id); }}>{open === r.id ? "Hide abstract" : "Abstract"}</button>}
                    </span>
                    {open === r.id && <span className="wr-abstract">{r.abstract}…</span>}
                  </span>
                </label>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

// --- Proof material ---

function ProofMaterial({ creative, sources, setSources, extraRefs, setExtraRefs }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(null);
  const [link, setLink] = useState("");
  const [book, setBook] = useState("");
  async function addFiles(files) {
    setError(null);
    for (const file of files) {
      setBusy(`Reading ${file.name}…`);
      try {
        const source = await readProofFile(file);
        setSources((old) => [...old, source]);
      } catch (failure) {
        setError({ message: `${file.name}: ${failure.message}` });
      }
    }
    setBusy("");
  }
  async function addLink(kind) {
    setError(null);
    setBusy(kind === "book" ? "Looking up the book…" : "Reading the page…");
    try {
      const source = await api("/api/sources/read", { method: "POST", json: kind === "book" ? { book } : { url: link.trim() } });
      setSources((old) => [...old, { kind: source.kind, label: source.label, text: source.text, url: source.url }]);
      if (source.reference) setExtraRefs((old) => [...old, source.reference]);
      if (kind === "book") setBook(""); else setLink("");
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy("");
    }
  }
  return (
    <div>
      <p className="lead">{creative
        ? "Add your own notes first: a draft, chapters you've written, character sheets, the world's history or rules, a plot outline. The AI keeps to their characters, names and events. This step is optional."
        : "Upload your own evidence first: data, drafts, lab notes, PDFs of papers, a thesis, code. The AI treats it as authoritative. This step is optional."}</p>
      <label className="wr-drop">
        <Icon name="upload" size={22} />
        <span><strong>Upload proof material</strong><br /><small>PDF, Word (.docx), ZIP, Excel/CSV, text, Markdown or code. Read in your browser; up to 12 files.</small></span>
        <input type="file" multiple hidden accept=".pdf,.docx,.zip,.xlsx,.csv,.tsv,.txt,.md,.tex,.bib,.json,.ipynb,.py,.r,.js,.ts,.html"
          onChange={(e) => { addFiles([...e.target.files]); e.target.value = ""; }} />
      </label>
      <div className="two-col">
        <div>
          <label htmlFor="wr-link">Add a web page or public GitHub repository</label>
          <div className="wr-inline">
            <input id="wr-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://… or https://github.com/owner/repo" />
            <button type="button" onClick={() => addLink("url")} disabled={!/^https?:\/\/\S+\.\S+/.test(link.trim()) || Boolean(busy)}>Add</button>
          </div>
        </div>
        <div>
          <label htmlFor="wr-book">Add a book (ISBN or title)</label>
          <div className="wr-inline">
            <input id="wr-book" value={book} onChange={(e) => setBook(e.target.value)} placeholder="978-0-19-… or exact title" />
            <button type="button" onClick={() => addLink("book")} disabled={!book.trim() || Boolean(busy)}>Add</button>
          </div>
        </div>
      </div>
      {busy && <p className="muted-text"><span className="job-orb small" aria-hidden="true" /> {busy}</p>}
      <ErrorNote error={error} />
      {sources.length > 0 && (
        <ul className="wr-sources">
          {sources.map((s, i) => (
            <li key={`${s.label}-${i}`}>
              <span className="badge muted">{s.kind}</span> {s.label} <span className="muted-text">· {s.text.length.toLocaleString()} characters</span>
              <button type="button" className="icon small" aria-label={`Remove ${s.label}`} onClick={() => setSources((old) => old.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {extraRefs.length > 0 && <p className="field-note">{extraRefs.length} of these will also be cited as references.</p>}
    </div>
  );
}

// --- The editor (left) ---

function autosize(el) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight + 2}px`;
}

function Area({ value, onChange, ...props }) {
  const ref = useRef(null);
  useEffect(() => autosize(ref.current), [value]);
  return <textarea ref={ref} value={value} onChange={(e) => { onChange(e.target.value); autosize(e.target); }} {...props} />;
}

/**
 * Sections (or scenes, poems, comic pages) with their text; blank lines separate paragraphs.
 * `keepLines` keeps single line breaks inside a paragraph (verse, script dialogue).
 */
function SectionsEditor({ sections, onChange, keepLines = false, unit = "section" }) {
  const toParagraphs = (text) => text.split(/\n\s*\n/).map((p) => (keepLines ? p.split("\n").map((l) => l.trim()).join("\n").trim() : p.replace(/\s*\n\s*/g, " ").trim())).filter(Boolean);
  const blank = unit === "scene" ? "" : unit === "page" ? `Page ${sections.length + 1}` : `New ${unit}`;
  const update = (index, patch) => onChange(sections.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const move = (index, by) => {
    const next = [...sections];
    const [item] = next.splice(index, 1);
    next.splice(Math.max(0, Math.min(next.length, index + by)), 0, item);
    onChange(next);
  };
  return (
    <div className="wr-sections">
      {sections.map((section, index) => (
        <div key={index} className={`wr-section level-${section.level || 1}`}>
          <div className="wr-section-head">
            <input value={section.heading} onChange={(e) => update(index, { heading: e.target.value })} aria-label="Heading" placeholder={unit === "scene" ? `Scene ${index + 1} (no heading)` : "Heading"} />
            <select value={section.level || 1} onChange={(e) => update(index, { level: Number(e.target.value) })} aria-label="Heading level">
              <option value={1}>Heading</option><option value={2}>Subheading</option>
            </select>
            <button type="button" className="icon small" onClick={() => move(index, -1)} aria-label="Move up" disabled={index === 0}>↑</button>
            <button type="button" className="icon small" onClick={() => move(index, 1)} aria-label="Move down" disabled={index === sections.length - 1}>↓</button>
            <button type="button" className="icon small" aria-label="Delete section" onClick={() => window.confirm(`Delete "${section.heading || "this section"}"?`) && onChange(sections.filter((_, i) => i !== index))}><Icon name="trash" size={14} /></button>
          </div>
          <Area value={section.paragraphs.join("\n\n")} rows={4} onChange={(text) => update(index, { paragraphs: toParagraphs(text) })}
            aria-label={`Text of ${section.heading || `${unit} ${index + 1}`}`} />
          <button type="button" className="link-button" onClick={() => onChange([...sections.slice(0, index + 1), { heading: blank, level: section.level || 1, paragraphs: [] }, ...sections.slice(index + 1)])}>+ Add a {unit} below</button>
        </div>
      ))}
      {!sections.length && <button type="button" onClick={() => onChange([{ heading: blank, level: 1, paragraphs: [] }])}>Add a {unit}</button>}
    </div>
  );
}

const lines = (list) => (list || []).join("\n");
const fromLines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);

function ManuscriptEditor({ draft, setDraft, options, setOptions }) {
  return (
    <div className="wr-editor-body">
      <label>Title</label>
      <Area value={draft.title || ""} rows={1} onChange={(title) => setDraft({ ...draft, title })} />
      <label>Author(s)</label>
      <input value={options.authors || ""} onChange={(e) => setOptions({ authors: e.target.value })} placeholder="e.g. A. Kumar, B. Singh" />
      <div className="two-col">
        <div><label>Affiliations</label><input value={options.affiliation || ""} onChange={(e) => setOptions({ affiliation: e.target.value })} /></div>
        <div><label>Corresponding author's email</label><input type="email" value={options.email || ""} onChange={(e) => setOptions({ email: e.target.value })} /></div>
      </div>
      <div className="two-col">
        <div><label>Running title</label><input value={draft.running_title || ""} onChange={(e) => setDraft({ ...draft, running_title: e.target.value })} /></div>
        <div><label>Keywords (separated by ;)</label><input value={(draft.keywords || []).join("; ")} onChange={(e) => setDraft({ ...draft, keywords: e.target.value.split(";").map((k) => k.trim()).filter(Boolean) })} /></div>
      </div>
      {(draft.abstract || []).length > 0 && <h3 className="wr-h">Abstract</h3>}
      {(draft.abstract || []).map((item, i) => (
        <div key={i} className="wr-abstract-item">
          <input value={item.heading} placeholder="(unstructured)" onChange={(e) => setDraft({ ...draft, abstract: draft.abstract.map((a, j) => (j === i ? { ...a, heading: e.target.value } : a)) })} />
          <Area value={item.text} rows={3} onChange={(text) => setDraft({ ...draft, abstract: draft.abstract.map((a, j) => (j === i ? { ...a, text } : a)) })} />
        </div>
      ))}
      <h3 className="wr-h">Main text</h3>
      <SectionsEditor sections={draft.sections || []} onChange={(sections) => setDraft({ ...draft, sections })} />
      {(draft.tables || []).length > 0 && <h3 className="wr-h">Tables</h3>}
      {(draft.tables || []).map((table, i) => (
        <div key={i} className="wr-table-edit">
          <label>Table {i + 1} caption</label>
          <input value={table.caption} onChange={(e) => setDraft({ ...draft, tables: draft.tables.map((t, j) => (j === i ? { ...t, caption: e.target.value } : t)) })} />
          <label>Cells (one row per line, cells separated by | ; first line is the header)</label>
          <Area value={[table.columns, ...table.rows].map((r) => r.join(" | ")).join("\n")} rows={4} onChange={(text) => {
            const rows = text.split("\n").filter((l) => l.trim()).map((l) => l.split("|").map((c) => c.trim()));
            setDraft({ ...draft, tables: draft.tables.map((t, j) => (j === i ? { ...t, columns: rows[0] || [], rows: rows.slice(1) } : t)) });
          }} />
          <button type="button" className="link-button" onClick={() => setDraft({ ...draft, tables: draft.tables.filter((_, j) => j !== i) })}>Remove this table</button>
        </div>
      ))}
      <h3 className="wr-h">Declarations</h3>
      {(draft.declarations || []).map((item, i) => (
        <div key={i} className="wr-abstract-item">
          <input value={item.heading} onChange={(e) => setDraft({ ...draft, declarations: draft.declarations.map((a, j) => (j === i ? { ...a, heading: e.target.value } : a)) })} />
          <Area value={item.text} rows={2} onChange={(text) => setDraft({ ...draft, declarations: draft.declarations.map((a, j) => (j === i ? { ...a, text } : a)) })} />
        </div>
      ))}
      <button type="button" className="link-button" onClick={() => setDraft({ ...draft, declarations: [...(draft.declarations || []), { heading: "Acknowledgements", text: "" }] })}>+ Add a declaration</button>
      {(draft.author_notes || []).length > 0 && (
        <div className="note note-warn"><strong>Before you submit</strong><ul>{draft.author_notes.map((n, i) => <li key={i}>{n}</li>)}</ul></div>
      )}
    </div>
  );
}

function BookEditor({ project, draft, setDraft, options, setOptions, part, setPart }) {
  const chapters = draft.chapters || [];
  const chapter = typeof part === "number" ? chapters[part] : null;
  const setChapter = (patch) => setDraft({ ...draft, chapters: chapters.map((c, i) => (i === part ? { ...c, ...patch } : c)) });
  const form = bookForm(options.book_type);
  const creative = form !== "nonfiction";
  const label = chapterLabel(options.book_type);
  const unit = { story: "scene", script: "scene", poetry: "poem", comic: "page", nonfiction: "section" }[form];
  return (
    <div className="wr-editor-body">
      <label htmlFor="wr-part">Edit</label>
      <select id="wr-part" value={String(part)} onChange={(e) => setPart(/^\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value)}>
        <option value="details">Book details (title page)</option>
        {creative && form !== "poetry" && <option value="characters">Characters page</option>}
        {(!creative || form === "poetry") && <option value="preface">{form === "poetry" ? "A note from the poet" : "Preface"}</option>}
        {creative ? (form === "story" && <option value="prologue">Prologue</option>) : <option value="introduction">Introduction</option>}
        {chapters.map((c, i) => <option key={i} value={i}>{label} {i + 1}: {bareTitle(c.title)}</option>)}
        {creative ? (form === "story" && <option value="epilogue">Epilogue</option>) : <option value="conclusion">Conclusion</option>}
        {!creative && <option value="glossary">Glossary</option>}
        <option value="blurb">Back-cover blurb</option>
      </select>
      {part === "details" && (
        <>
          <label>Book name</label><Area rows={1} value={draft.title || ""} onChange={(title) => setDraft({ ...draft, title })} />
          <label>Subtitle</label><Area rows={1} value={draft.subtitle || ""} onChange={(subtitle) => setDraft({ ...draft, subtitle })} />
          <div className="two-col">
            <div><label>Author(s)</label><input value={options.authors || ""} onChange={(e) => setOptions({ authors: e.target.value })} /></div>
            <div><label>Publisher</label><input value={options.publisher || ""} onChange={(e) => setOptions({ publisher: e.target.value })} /></div>
            <div><label>Edition</label><input value={options.edition || ""} onChange={(e) => setOptions({ edition: e.target.value })} placeholder="First" /></div>
            <div><label>ISBN</label><input value={options.isbn || ""} onChange={(e) => setOptions({ isbn: e.target.value })} /></div>
            <div><label>Year</label><input value={options.year || ""} onChange={(e) => setOptions({ year: e.target.value })} /></div>
          </div>
          <label>Dedication</label><Area rows={2} value={options.dedication || ""} onChange={(dedication) => setOptions({ dedication })} />
        </>
      )}
      {part === "characters" && (
        <>
          <label>Characters (one per line: Name — who they are, without spoilers). Leave empty for no characters page.</label>
          <Area rows={10} value={(draft.characters || []).map((c) => `${c.name} — ${c.intro}`).join("\n")}
            onChange={(text) => setDraft({ ...draft, characters: fromLines(text).map((l) => { const [name, ...rest] = l.split(/\s+[—–-]\s+/); return { name: name.trim(), intro: rest.join(" — ").trim() }; }) })} />
        </>
      )}
      {["preface", "introduction", "conclusion", "blurb", "prologue", "epilogue"].includes(part) && (
        <>
          <label>{part === "blurb" ? "Back-cover blurb" : part.charAt(0).toUpperCase() + part.slice(1)} (blank lines separate paragraphs)</label>
          <Area rows={10} value={draft[part] || ""} onChange={(value) => setDraft({ ...draft, [part]: value })} />
        </>
      )}
      {part === "glossary" && (
        <>
          <label>Glossary (one term per line: Term — definition)</label>
          <Area rows={12} value={(draft.glossary || []).map((g) => `${g.term} — ${g.definition}`).join("\n")}
            onChange={(text) => setDraft({ ...draft, glossary: fromLines(text).map((l) => { const [term, ...rest] = l.split(/\s+[—–-]\s+/); return { term: term.trim(), definition: rest.join(" — ").trim() }; }) })} />
        </>
      )}
      {chapter && creative && (
        <>
          <label>{label} title</label><Area rows={1} value={chapter.title} onChange={(title) => setChapter({ title })} />
          <h3 className="wr-h">{unit.charAt(0).toUpperCase() + unit.slice(1)}s</h3>
          <p className="muted-text">{{
            story: "Each box is a scene; a scene break (* * *) is placed between scenes. Blank lines separate paragraphs.",
            script: "Each box is a scene with its heading. Dialogue: the NAME in capitals on its own line, an optional (note) line, then the line spoken. Transitions such as CUT TO: in capitals.",
            poetry: "Each box is a poem with its title. Line breaks are kept; a blank line starts a new stanza.",
            comic: "Each box is a page. Start panels with \"Panel 1:\", balloons with \"NAME:\", and use \"CAPTION:\" and \"SFX:\". Blank lines separate them.",
          }[form]}</p>
          <SectionsEditor sections={chapter.sections || []} onChange={(sections) => setChapter({ sections })} keepLines={form === "script" || form === "poetry"} unit={unit} />
        </>
      )}
      {chapter && !creative && (
        <>
          <label>Chapter title</label><Area rows={1} value={chapter.title} onChange={(title) => setChapter({ title })} />
          {(project.options.learning_objectives || chapter.objectives?.length > 0) && (
            <><label>Learning objectives (one per line)</label><Area rows={3} value={lines(chapter.objectives)} onChange={(t) => setChapter({ objectives: fromLines(t) })} /></>
          )}
          <h3 className="wr-h">Sections</h3>
          <SectionsEditor sections={chapter.sections || []} onChange={(sections) => setChapter({ sections })} />
          {(chapter.case_study || project.options.case_studies) && (
            <>
              <label>Case study title</label><input value={chapter.case_study?.title || ""} onChange={(e) => setChapter({ case_study: { ...(chapter.case_study || {}), title: e.target.value } })} />
              <label>Case study</label><Area rows={4} value={chapter.case_study?.text || ""} onChange={(text) => setChapter({ case_study: { ...(chapter.case_study || {}), text } })} />
            </>
          )}
          <label>Key points (one per line)</label><Area rows={3} value={lines(chapter.key_points)} onChange={(t) => setChapter({ key_points: fromLines(t) })} />
          <label>Chapter summary</label><Area rows={3} value={chapter.summary || ""} onChange={(summary) => setChapter({ summary })} />
          <label>Review questions (one per line)</label><Area rows={3} value={lines(chapter.questions)} onChange={(t) => setChapter({ questions: fromLines(t) })} />
        </>
      )}
    </div>
  );
}

// --- Figures, review, references ---

function FiguresPanel({ project, onProject, chapter }) {
  const [tab, setTab] = useState("data");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [caption, setCaption] = useState("");
  const [description, setDescription] = useState("");
  const [credit, setCredit] = useState("");
  const [after, setAfter] = useState("");
  const [options, setOptions] = useState([]);
  const [choice, setChoice] = useState(0);
  const sections = project.mode === "book" ? (project.draft?.chapters?.[chapter]?.sections || []) : (project.draft?.sections || []);
  async function add(json) {
    setBusy(true);
    setError(null);
    try {
      onProject(await api(`/api/manuscript/${project.id}/figures`, { method: "POST", json: { caption, after, chapter: project.mode === "book" ? chapter : undefined, ...json } }));
      setCaption("");
      setDescription("");
      setOptions([]);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }
  async function readSheet(file) {
    setError(null);
    try {
      const rows = readRows(file.name, new Uint8Array(await file.arrayBuffer()));
      const found = suggestCharts(rows);
      if (!found.length) throw new Error("No numeric columns were found. The first row should hold the column names.");
      setOptions(found);
      setChoice(0);
    } catch (failure) {
      setError({ message: failure.message });
    }
  }
  const remove = async (n) => {
    if (!window.confirm(`Delete Figure ${n}? Later figures are renumbered.`)) return;
    onProject(await api(`/api/manuscript/${project.id}/figures/${n}`, { method: "DELETE" }));
  };
  return (
    <div className="wr-panel">
      {(project.figures || []).length > 0 && (
        <ol className="wr-figure-list">
          {project.figures.map((f) => (
            <li key={f.number}>
              {f.svg ? <span className="wr-thumb" dangerouslySetInnerHTML={{ __html: f.svg }} /> : f.image ? <img className="wr-thumb" src={f.image} alt="" /> : null}
              <span><strong>Figure {f.number}</strong>{project.mode === "book" && Number.isInteger(f.chapter) ? ` · Chapter ${f.chapter + 1}` : ""}<br /><small>{f.caption}</small></span>
              <button type="button" className="icon small" aria-label={`Delete figure ${f.number}`} onClick={() => remove(f.number)}><Icon name="trash" size={14} /></button>
            </li>
          ))}
        </ol>
      )}
      <div className="segmented">
        {[["data", "From my data"], ["chart", "Chart from the text"], ["diagram", "Diagram"], ["free", "Free photo"], ["upload", "Upload"]].map(([key, label]) => (
          <button key={key} type="button" className={tab === key ? "on" : ""} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      {tab === "data" && (
        <>
          <p className="field-note">Upload a spreadsheet (CSV or Excel). The first row names the columns. You get 2–3 suitable chart types, drawn in a journal style with a colour-blind-safe palette.</p>
          <input type="file" accept=".csv,.tsv,.xlsx,.txt" onChange={(e) => e.target.files?.[0] && readSheet(e.target.files[0])} />
          {options.length > 0 && (
            <div className="wr-chart-options">
              {options.map((o, i) => (
                <button key={o.name} type="button" className={`wr-chart-option${choice === i ? " on" : ""}`} onClick={() => setChoice(i)}>
                  <span dangerouslySetInnerHTML={{ __html: chartSvg(checkChart(o.spec, null)) }} />
                  <strong>{o.name}</strong><small>{o.why}</small>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {["chart", "diagram", "free"].includes(tab) && (
        <>
          <label>{tab === "free" ? "What should the photo show?" : `What should the ${tab} show?`}</label>
          <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={tab === "chart" ? "e.g. prevalence by age group (numbers must be in the text)" : tab === "diagram" ? "e.g. the steps of the method" : "e.g. electron microscope"} />
        </>
      )}
      {tab === "upload" && (
        <>
          <label>Image credit and licence</label>
          <input value={credit} onChange={(e) => setCredit(e.target.value)} placeholder="Photo by the authors" />
        </>
      )}
      <label>Caption</label>
      <input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Figure legend (optional for charts and diagrams)" />
      <label>Place it after</label>
      <select value={after} onChange={(e) => setAfter(e.target.value)}>
        <option value="">Where it is first mentioned</option>
        {sections.map((s, i) => <option key={i} value={s.heading}>{s.heading}</option>)}
      </select>
      <div className="actions">
        {tab === "data" && options[choice] && (
          <>
            <button className="primary" disabled={busy} onClick={() => add({ source: "data", spec: options[choice].spec, credit: "Drawn from the authors' data." })}>Add this chart</button>
            <button type="button" onClick={() => downloadBlob(new Blob([sourceDataCsv(options[choice].spec)], { type: "text/csv" }), `figure-source-data.csv`)}><Icon name="download" /> Source data (CSV)</button>
          </>
        )}
        {["chart", "diagram", "free"].includes(tab) && <button className="primary" disabled={busy || !description.trim()} onClick={() => add({ source: tab, description })}>{busy ? "Working…" : "Create figure"}</button>}
        {tab === "upload" && (
          <label className="button">
            <Icon name="upload" /> {busy ? "Uploading…" : "Choose image"}
            <input type="file" hidden accept="image/jpeg,image/png,image/webp" disabled={busy || !credit.trim()} onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setBusy(true);
              try {
                const saved = await uploadImage(file);
                await add({ source: "upload", key: saved.key, credit });
              } catch (failure) {
                setError(failure);
                setBusy(false);
              }
            }} />
          </label>
        )}
      </div>
      <ErrorNote error={error} />
    </div>
  );
}

function ReviewPanel({ project, onProject, onRevise, busy }) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  const review = cleanReview(project.review);
  async function run() {
    setRunning(true);
    setError(null);
    try {
      onProject(await api(`/api/manuscript/${project.id}/review`, { method: "POST" }));
    } catch (failure) {
      setError(failure);
    } finally {
      setRunning(false);
    }
  }
  return (
    <div className="wr-panel">
      <p className="field-note">Three AI reviewers (harsh but fair, critical, open-minded) score the draft and list concrete fixes you can apply.</p>
      <button onClick={run} disabled={running || busy}><Icon name="sparkles" /> {running ? "Reviewing…" : review ? "Review again" : "Run quality review"}</button>
      <ErrorNote error={error} />
      {review && (
        <div className="wr-review">
          <div className="wr-scores">
            {Object.entries(review.scores).map(([key, value]) => <span key={key} className="wr-score"><strong>{value}</strong>/10<small>{key}</small></span>)}
          </div>
          <p><strong>{review.decision}</strong> · {review.summary}</p>
          {review.placeholders > 0 && <p className="warn-text">{review.placeholders} [[placeholders]] still need your facts.</p>}
          <div className="two-col">
            <div><h4>Strengths</h4><ul>{review.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul></div>
            <div><h4>Weaknesses</h4><ul>{review.weaknesses.map((s, i) => <li key={i}>{s}</li>)}</ul></div>
          </div>
          <h4>Fixes</h4>
          <ol>{review.fixes.map((f, i) => (
            <li key={i}><strong>{f.where}:</strong> {f.change} {f.instruction && <button type="button" className="link-button" disabled={busy} onClick={() => onRevise(f.instruction)}>Apply with AI</button>}</li>
          ))}</ol>
          {review.questions.length > 0 && <><h4>Questions for you</h4><ul>{review.questions.map((q, i) => <li key={i}>{q}</li>)}</ul></>}
        </div>
      )}
    </div>
  );
}

/** A saved review without advice that calls the (real) citations placeholders; reviews saved before the server dropped it had some. */
function cleanReview(review) {
  if (!review) return review;
  const count = Number(review.placeholders) || 0;
  const keep = (text) => !wrongAboutPlaceholders(text, count);
  return {
    ...review,
    summary: String(review.summary || "").split(/(?<=[.!?])\s+/).filter(keep).join(" "),
    strengths: (review.strengths || []).filter(keep), weaknesses: (review.weaknesses || []).filter(keep),
    fixes: (review.fixes || []).filter((f) => keep(f.change) && keep(f.instruction || "")),
    questions: (review.questions || []).filter(keep),
  };
}

function ReferencesPanel({ project }) {
  const refs = project.references || [];
  const name = (project.draft?.title || "references").replace(/[^A-Za-z0-9]+/g, "-").slice(0, 50);
  return (
    <div className="wr-panel">
      <p className="field-note">Cite in the text with the id in square brackets, such as [R3]. The list and numbering are made in the chosen style.</p>
      <div className="actions">
        <button type="button" onClick={() => downloadBlob(new Blob([toBibtex(refs)], { type: "application/x-bibtex" }), `${name}.bib`)}><Icon name="download" /> BibTeX</button>
        <button type="button" onClick={() => downloadBlob(new Blob([toRis(refs)], { type: "application/x-research-info-systems" }), `${name}.ris`)}><Icon name="download" /> RIS (EndNote, Zotero)</button>
      </div>
      <ol className="wr-ref-list">
        {refs.map((r) => (
          <li key={r.id}>
            <button type="button" className="chip" title="Copy the citation" onClick={() => navigator.clipboard?.writeText(`[${r.id}]`)}>{r.id}</button>
            <span>{r.title} <span className="muted-text">({r.year || "n.d."})</span></span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// --- Fill in details (placeholders) ---

function FillPanel({ project, draft, setDraft, options, setOptions, onProject, busy, setBusy }) {
  const found = useMemo(() => findPlaceholders(draft), [draft]);
  const guesses = useMemo(() => guessValues(found, options, true), [found, options]);
  const [values, setValues] = useState({});
  const [details, setDetails] = useState("");
  const [find, setFind] = useState("");
  const [replacement, setReplacement] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  const total = found.reduce((n, p) => n + p.count, 0);
  const valueOf = (key) => values[key] ?? guesses[key] ?? "";
  const filled = Object.fromEntries(found.map((p) => [p.key, valueOf(p.key).trim()]).filter(([, v]) => v));
  const OPTION_TEXTS = ["authors", "affiliation", "dedication"];
  const matches = useMemo(() => {
    if (find.length < 2) return 0;
    return [...textsOf(draft), ...OPTION_TEXTS.map((k) => String(options[k] || ""))].reduce((n, text) => n + text.split(find).length - 1, 0);
  }, [find, draft, options]); // eslint-disable-line react-hooks/exhaustive-deps

  function replaceAll() {
    const count = found.filter((p) => filled[p.key]).reduce((n, p) => n + p.count, 0);
    setDraft(fillPlaceholders(draft, filled));
    setValues({});
    setNote(`${count} placeholder${count === 1 ? "" : "s"} replaced. To change a detail again, use "Change text everywhere" below.`);
  }
  async function fillWithAi() {
    setBusy("fill");
    setError(null);
    setNote("");
    try {
      let data = await api(`/api/manuscript/${project.id}/fill`, { method: "POST", json: { draft, values: filled, details } });
      onProject(data);
      let left = data.placeholders_left;
      for (let round = 1; left > 0 && round < 4; round += 1) {
        data = await api(`/api/manuscript/${project.id}/fill`, { method: "POST", json: { details, again: true } });
        onProject(data);
        if (data.placeholders_left >= left) {
          left = data.placeholders_left;
          break;
        }
        left = data.placeholders_left;
      }
      setValues({});
      setNote(left ? `${left} placeholder${left === 1 ? " is" : "s are"} left: type them in above, or try again.` : "Done: no placeholders are left. \"Undo last revision\" below goes back.");
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy("");
    }
  }
  function changeEverywhere() {
    const swap = (text) => text.split(find).join(replacement);
    setDraft(mapStrings(draft, swap));
    const patch = Object.fromEntries(OPTION_TEXTS.filter((k) => String(options[k] || "").includes(find)).map((k) => [k, swap(String(options[k]))]));
    if (Object.keys(patch).length) setOptions(patch);
    setNote(`"${find}" changed to "${replacement}" in ${matches} place${matches === 1 ? "" : "s"}.`);
    setFind("");
    setReplacement("");
  }

  return (
    <div className="wr-fill">
      <h3 className="wr-h">Fill in details</h3>
      {found.length > 0 ? (
        <>
          <p className="field-note">{total} placeholder{total === 1 ? "" : "s"} in the text. Type your details to replace {total === 1 ? "it" : "them"} everywhere, or let the AI fill them from your details and write the rest out of the text.</p>
          <div className="wr-fill-list">
            {found.map((p) => (
              <label key={p.key} className="wr-fill-row">
                <span><mark className="ph">[{p.label}]</mark>{p.count > 1 && <small className="muted-text"> {p.count}×</small>}</span>
                <input value={valueOf(p.key)} onChange={(e) => setValues({ ...values, [p.key]: e.target.value })} placeholder="Your detail" aria-label={`Value for ${p.label}`} />
              </label>
            ))}
          </div>
          <div className="actions">
            <button type="button" className="primary" disabled={!Object.keys(filled).length || Boolean(busy)} onClick={replaceAll}>Replace in the whole document</button>
          </div>
          <label htmlFor="wr-details">Your details in your own words (optional)</label>
          <Area id="wr-details" rows={2} value={details} onChange={setDetails} placeholder="e.g. I am Dr A. Kumar of XYZ University. Thank the ABC Research Centre for access to its data." />
          <div className="actions">
            <button type="button" className="accent" disabled={Boolean(busy)} onClick={fillWithAi}><Icon name="wand" /> {busy === "fill" ? "Filling in… (up to a minute)" : "Fill the rest with AI"}</button>
          </div>
          <p className="field-note">The AI uses only the details you give. Anything it doesn't know is written out of the sentence, never invented.</p>
        </>
      ) : <p className="field-note">No placeholders: every detail is filled in.</p>}
      <label htmlFor="wr-find">Change text everywhere (for example a name or an institution)</label>
      <div className="wr-inline wr-find">
        <input id="wr-find" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find" />
        <input value={replacement} onChange={(e) => setReplacement(e.target.value)} placeholder="Replace with" aria-label="Replace with" />
        <button type="button" disabled={find.length < 2 || !matches || Boolean(busy)} onClick={changeEverywhere}>{find.length >= 2 ? `Replace ${matches}` : "Replace"}</button>
      </div>
      {note && <p className="note">{note}</p>}
      <ErrorNote error={error} />
    </div>
  );
}

// --- Sources (books) ---

const refLine = (r) => {
  const authors = (r.authors || []).slice(0, 2).map((a) => a.family).filter(Boolean).join(", ") + ((r.authors || []).length > 2 ? " et al." : "");
  return `${authors || "No author"} (${r.year || "n.d."}). ${r.title}${r.journal || r.publisher ? `. ${r.journal || r.publisher}` : ""}`;
};

/** Chapter buttons ("Chapter 2", "Chapter 5") that open that chapter in the editor. */
function ChapterLinks({ numbers, label, onOpen, none }) {
  if (!numbers?.length) return <span className="muted-text">{none}</span>;
  return (
    <span className="wr-src-chapters">
      {numbers.map((n) => <button key={n} type="button" className="chip" onClick={() => onOpen(n)}>{label} {n}</button>)}
    </span>
  );
}

/**
 * Every source a book was written from, by category: the author's own (files, links, notes and
 * books they added; more can be added here and are used by later AI revisions, best-matching
 * first) and the published works found by research, each with the chapters it fits or is cited in.
 */
function SourcesPanel({ project, onProject, onOpenChapter }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(null);
  const [link, setLink] = useState("");
  const [noteLabel, setNoteLabel] = useState("");
  const [note, setNote] = useState("");
  const label = chapterLabel(project.options.book_type);
  const own = project.sources || [];
  const ownRefs = (project.references || []).filter((r) => r.own);
  const research = (project.references || []).filter((r) => !r.own);
  const use = project.reference_use || {};
  const creative = bookForm(project.options.book_type) !== "nonfiction";

  async function run(message, work) {
    setError(null);
    setBusy(message);
    try {
      await work();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy("");
    }
  }
  const add = async (source) => onProject(await api(`/api/manuscript/${project.id}/sources`, { method: "POST", json: source }));
  const addFiles = (files) => run("Reading the file…", async () => {
    for (const file of files) await add(await readProofFile(file));
  });
  const addLink = () => run("Reading the page…", async () => {
    const source = await api("/api/sources/read", { method: "POST", json: { url: link.trim() } });
    await add({ kind: source.kind, label: source.label, text: source.text, url: source.url });
    setLink("");
  });
  const addNote = () => run("Adding your notes…", async () => {
    await add({ kind: "notes", label: noteLabel.trim() || "My notes", text: note });
    setNote("");
    setNoteLabel("");
  });
  const remove = (s, i) => window.confirm(`Remove "${s.label}" from this ${project.mode}'s sources?`)
    && run("Removing…", async () => onProject(await api(`/api/manuscript/${project.id}/sources/${i}`, { method: "DELETE" })));

  return (
    <div className="wr-panel wr-sources-panel">
      <p className="lead">Everything this book was written from. Add more of your own material here: from now on "Revise with AI" and "Fill in details" use it, the sources that best match the {label.toLowerCase()} being changed first.</p>

      <h3 className="wr-h">Your own sources ({own.length + ownRefs.length})</h3>
      {!own.length && !ownRefs.length && <p className="muted-text">None yet. {creative ? "Add your notes, a draft or a character list" : "Add your data, drafts or papers"} below.</p>}
      <ul className="wr-src-list">
        {own.map((s, i) => (
          <li key={`${s.label}-${i}`}>
            <div className="wr-src-head">
              <span className="badge muted">{s.kind}</span>
              <strong>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.label}</a> : s.label}</strong>
              {s.later && <span className="badge">added after writing</span>}
              <span className="muted-text">{s.chars.toLocaleString()} characters</span>
              <button type="button" className="icon small" aria-label={`Remove ${s.label}`} onClick={() => remove(s, i)} disabled={Boolean(busy)}><Icon name="trash" size={14} /></button>
            </div>
            {s.preview && <p className="muted-text wr-src-preview">{s.preview}{s.chars > s.preview.length ? "…" : ""}</p>}
            <div><small>Matches:</small> <ChapterLinks numbers={(s.chapters || []).map((c) => c.chapter)} label={label} onOpen={onOpenChapter} none="no chapter shares its key words yet" /></div>
          </li>
        ))}
        {ownRefs.map((r) => (
          <li key={r.id}>
            <div className="wr-src-head"><span className="badge muted">{r.kind === "book" ? "book" : "reference"}</span> <span>{refLine(r)}</span></div>
            <div><small>Cited in:</small> <ChapterLinks numbers={use[r.id]} label={label} onOpen={onOpenChapter} none="not cited yet" /></div>
          </li>
        ))}
      </ul>

      <h3 className="wr-h">Add your own source</h3>
      <label className="wr-drop">
        <Icon name="upload" size={22} />
        <span><strong>Upload a file</strong><br /><small>PDF, Word (.docx), ZIP, Excel/CSV, text or Markdown. Read in your browser.</small></span>
        <input type="file" multiple hidden accept=".pdf,.docx,.zip,.xlsx,.csv,.tsv,.txt,.md,.tex,.bib,.json,.html"
          onChange={(e) => { addFiles([...e.target.files]); e.target.value = ""; }} disabled={Boolean(busy)} />
      </label>
      <label htmlFor="wr-src-link">A web page or public GitHub repository</label>
      <div className="wr-inline">
        <input id="wr-src-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" />
        <button type="button" onClick={addLink} disabled={!/^https?:\/\/\S+\.\S+/.test(link.trim()) || Boolean(busy)}>Add</button>
      </div>
      <label htmlFor="wr-src-note">Or paste your own notes</label>
      <input value={noteLabel} onChange={(e) => setNoteLabel(e.target.value)} placeholder="Name, e.g. Character notes" aria-label="Name of the notes" />
      <Area id="wr-src-note" rows={4} value={note} onChange={setNote} placeholder={creative ? "e.g. Mira is 19, left-handed, afraid of deep water; the dragon's name is Ash" : "e.g. Our 2024 survey: 412 respondents, 61% women…"} />
      <div className="actions"><button type="button" onClick={addNote} disabled={note.trim().length < 20 || Boolean(busy)}>Add notes</button></div>
      {busy && <p className="muted-text"><span className="job-orb small" aria-hidden="true" /> {busy}</p>}
      <ErrorNote error={error} />

      {research.length > 0 && (
        <>
          <h3 className="wr-h">Research: published works ({research.length})</h3>
          <ul className="wr-src-list">
            {research.map((r) => (
              <li key={r.id}>
                <div className="wr-src-head"><span>{r.doi ? <a href={`https://doi.org/${r.doi}`} target="_blank" rel="noreferrer">{refLine(r)}</a> : refLine(r)}</span></div>
                <div><small>Cited in:</small> <ChapterLinks numbers={use[r.id]} label={label} onOpen={onOpenChapter} none="not cited" /></div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// --- Workspace ---

function Workspace({ initial, onClose, me }) {
  const [project, setProject] = useState(initial);
  const [draft, setDraftState] = useState(initial.draft);
  const [options, setOptionsState] = useState(initial.options);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState(null);
  const [tool, setTool] = useState("edit");
  const [part, setPart] = useState(initial.mode === "book" ? 0 : null);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState("");
  const [zoom, setZoom] = useState(0.62);
  const [pageCount, setPageCount] = useState(0);
  const [pdfNote, setPdfNote] = useState("");
  const [reviseLabel, setReviseLabel] = useState("");
  const [previewProject, setPreviewProject] = useState(initial);
  const pagesRef = useRef(null);
  const dirty = useRef(false);
  const isBook = project.mode === "book";
  const creative = isBook && bookForm(options.book_type) !== "nonfiction";

  const setDraft = (next) => {
    dirty.current = true;
    setDraftState(next);
  };
  const setOptions = (patch) => {
    dirty.current = true;
    setOptionsState((old) => ({ ...old, ...patch }));
  };
  const adopt = (data) => {
    setProject(data);
    setDraftState(data.draft);
    setOptionsState(data.options);
    dirty.current = false;
  };

  // The preview follows edits after a short pause.
  useEffect(() => {
    const timer = setTimeout(() => setPreviewProject({ ...project, draft, options }), 350);
    return () => clearTimeout(timer);
  }, [draft, options, project]);

  // Autosave.
  useEffect(() => {
    if (!dirty.current) return undefined;
    setSaving("Unsaved changes");
    const timer = setTimeout(async () => {
      setSaving("Saving…");
      try {
        const data = await api(`/api/manuscript/${project.id}`, { method: "PUT", json: {
          draft, layout: options.layout, style: options.style,
          ...Object.fromEntries(["authors", "publisher", "edition", "isbn", "year", "dedication", "book_name", "subtitle", "affiliation", "email"].map((k) => [k, options[k] ?? ""])),
        } });
        setProject((old) => ({ ...old, word_count: data.word_count, updated_at: data.updated_at }));
        dirty.current = false;
        setSaving("Saved");
      } catch (failure) {
        setSaving("Not saved");
        setError(failure);
      }
    }, 1200);
    return () => clearTimeout(timer);
  }, [draft, options]); // eslint-disable-line react-hooks/exhaustive-deps

  // Revise with AI. A long chapter is revised a part at a time (the server keeps the revision and
  // the draft stays whole after each part); busy spells and the free per-minute AI limit are waited
  // out, then it carries on by itself.
  async function reviseWith(text, chapter = typeof part === "number" ? part : 0) {
    setBusy("revise");
    setError(null);
    const call = async (path, json, label) => {
      for (let attempt = 0; ; attempt += 1) {
        setReviseLabel(label);
        try {
          return await api(path, { method: "POST", json });
        } catch (failure) {
          const busyNow = !failure.status || failure.status >= 500 || failure.status === 429;
          const seconds = failure.retryAfter ? failure.retryAfter + 2
            : attempt < 5 && busyNow && /busy|high demand|overloaded|try again|timed out|time limit|reach the server/i.test(`${failure.message} ${failure.hint}`) ? 15 * (attempt + 1) : 0;
          if (!seconds || attempt >= 20) throw failure;
          for (let left = Math.ceil(seconds); left > 0; left -= 1) {
            setReviseLabel(failure.retryAfter ? `The free AI limit for this minute is reached: carrying on in ${left} s` : `The AI is busy: trying again in ${left} s`);
            await wait(1000);
          }
        }
      }
    };
    try {
      let data = await call(`/api/manuscript/${project.id}/revise`, { instruction: text, chapter }, "Revising…");
      adopt(data);
      let last = -1;
      while (data.revising) {
        // No progress means another request still holds this part: ask again gently.
        if (data.revising.done === last) await wait(4000);
        last = data.revising.done;
        data = await call(`/api/manuscript/${project.id}/revise/next`, undefined, `Revising part ${data.revising.done + 1} of ${data.revising.total}…`);
        adopt(data);
      }
      setInstruction("");
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy("");
      setReviseLabel("");
    }
  }
  async function undo() {
    try {
      adopt(await api(`/api/manuscript/${project.id}/undo`, { method: "POST" }));
    } catch (failure) {
      setError(failure);
    }
  }
  async function downloadWord() {
    setBusy("docx");
    setError(null);
    try {
      const blob = await exportDocx({ ...project, draft, options });
      downloadBlob(blob, `${(draft.title || "document").replace(/[^A-Za-z0-9]+/g, "-").slice(0, 60)}.docx`);
    } catch (failure) {
      setError({ message: `The Word file couldn't be made: ${failure.message}` });
    } finally {
      setBusy("");
    }
  }
  // A real PDF file, typeset in the browser from the same layout as the preview. Scripts that join
  // letters (Hindi, Bengali, Arabic...) can't be set by the PDF maker: for them the browser's own
  // Save as PDF opens instead.
  async function downloadPdf() {
    setError(null);
    setPdfNote("");
    const doc = { ...project, draft, options };
    const text = JSON.stringify(draft);
    if (needsBrowserPdf(text)) {
      setPdfNote("This text's script joins letters (as Hindi does), which the PDF maker can't set correctly, so your browser's print window opened: choose Save as PDF there.");
      try {
        printPages(pagesRef.current, draft.title || "Document", pageSize(options.layout));
      } catch (failure) {
        setError({ message: failure.message });
      }
      return;
    }
    setBusy("pdf");
    try {
      const [{ buildPdf, PDF_FONTS }, { loadPdfFonts }, { guessLanguage }] = await Promise.all([
        import("../lib/exportPdf.js"), import("../lib/pdfFonts.js"), import("../lib/exportEpub.js"),
      ]);
      const fonts = await loadPdfFonts(PDF_FONTS[options.layout?.font] || "tinos");
      const built = await buildPdf(doc, { fonts, loadFigure: figureBytes, language: guessLanguage(text) });
      const name = (draft.title || "document").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "document";
      downloadBlob(new Blob([built.data], { type: "application/pdf" }), `${name}.pdf`);
      if (built.warnings.length) setPdfNote(built.warnings.join(" "));
    } catch (failure) {
      setError({ message: `The PDF couldn't be made: ${failure.message}` });
    } finally {
      setBusy("");
    }
  }
  const words = useMemo(() => {
    const count = (sections) => (sections || []).reduce((n, s) => n + s.paragraphs.join(" ").split(/\s+/).filter(Boolean).length, 0);
    return isBook ? (draft.chapters || []).reduce((n, c) => n + count(c.sections), 0) : count(draft.sections);
  }, [draft, isBook]);

  return (
    <div className="wr-workspace">
      <div className="wr-toolbar card">
        <button type="button" onClick={onClose}><Icon name="list" /> Projects</button>
        <strong className="wr-doc-name">{draft.title || "Untitled"}</strong>
        <span className="muted-text">{words.toLocaleString()} words · {pageCount} pages · {saving || "Saved"}</span>
        <span className="spacer" />
        {!creative && (
          <label className="wr-inline-label">Citation style
            <select value={options.style} onChange={(e) => setOptions({ style: e.target.value })}>{Object.entries(STYLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
        )}
        <button type="button" onClick={downloadWord} disabled={busy === "docx"}><Icon name="download" /> {busy === "docx" ? "Making…" : "Word"}</button>
        <button type="button" onClick={downloadPdf} disabled={busy === "pdf"}><Icon name="download" /> {busy === "pdf" ? "Making…" : "PDF"}</button>
      </div>
      <ErrorNote error={error} />
      {pdfNote && <div className="note note-warn">{pdfNote}</div>}
      {project.warnings?.length > 0 && <div className="note note-warn"><ul>{project.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
      <div className="wr-split">
        <div className="wr-left card">
          <div className="segmented wr-tools">
            {[["edit", "Edit"], ["layout", isBook ? "Book layout" : "Page layout"], ["ai", "Revise with AI"], ...(isBook ? [["sources", "Sources"]] : []), ["figures", "Figures"], ["review", "Quality review"],
              ...(creative ? [] : [["refs", "References"]]), ...(isBook ? [["ebook", "Publish (Kindle, Play, D2D)"]] : []), ["share", "Share on social"]].map(([key, label]) => (
              <button key={key} type="button" className={tool === key ? "on" : ""} onClick={() => setTool(key)}>{label}</button>
            ))}
          </div>
          {tool === "edit" && (isBook
            ? <BookEditor project={project} draft={draft} setDraft={setDraft} options={options} setOptions={setOptions} part={part} setPart={setPart} />
            : <ManuscriptEditor draft={draft} setDraft={setDraft} options={options} setOptions={setOptions} />)}
          {tool === "layout" && <LayoutPanel mode={project.mode} layout={options.layout} onChange={(layout) => setOptions({ layout })} />}
          {tool === "ai" && (
            <div className="wr-panel">
              <FillPanel project={project} draft={draft} setDraft={setDraft} options={options} setOptions={setOptions} onProject={adopt} busy={busy} setBusy={setBusy} />
              <h3 className="wr-h">Revise with AI</h3>
              {isBook && (
                <>
                  <label>{chapterLabel(options.book_type)} to revise</label>
                  <select value={typeof part === "number" ? part : 0} onChange={(e) => setPart(Number(e.target.value))}>
                    {(draft.chapters || []).map((c, i) => <option key={i} value={i}>{chapterLabel(options.book_type)} {i + 1}: {bareTitle(c.title)}</option>)}
                  </select>
                </>
              )}
              <label htmlFor="wr-instruction">What should change?</label>
              <Area id="wr-instruction" rows={3} value={instruction} onChange={setInstruction} placeholder={creative ? "e.g. Make the ending of this chapter more suspenseful and add a scene between Mira and her brother" : "e.g. Expand the discussion of limitations and compare with the 2021 trials"} />
              <div className="chips">
                {(creative
                  ? ["Expand every scene with more detail", "Make the dialogue sharper", "Add more suspense", "Make it funnier", "Show more of the characters' feelings", "Simplify the language for younger readers"]
                  : ["Make it more concise", "Strengthen the argument with more citations", "Simplify the language for students", "Add a section on limitations", "Improve transitions between paragraphs"]).map((chip) => (
                  <button key={chip} type="button" className="chip" onClick={() => setInstruction(chip)}>{chip}</button>
                ))}
              </div>
              <div className="actions">
                <button className="accent" disabled={!instruction.trim() || Boolean(busy)} onClick={() => reviseWith(instruction)}><Icon name="wand" /> {busy === "revise" ? reviseLabel || "Revising…" : "Revise"}</button>
                {project.can_undo && <button onClick={undo} disabled={Boolean(busy)}>Undo last revision</button>}
              </div>
              {project.revising && busy !== "revise" && (
                <div className="note note-warn">
                  A revision stopped after part {project.revising.done} of {project.revising.total}: “{project.revising.instruction}”.{" "}
                  <button type="button" className="small" disabled={Boolean(busy)} onClick={() => reviseWith(project.revising.instruction, project.revising.chapter ?? 0)}>Carry on</button>{" "}
                  or choose Undo to go back to the text from before it.
                </div>
              )}
              {project.revisions?.length > 0 && <ul className="wr-revisions">{project.revisions.slice().reverse().map((r, i) => <li key={i}>{r.note} <span className="muted-text">{r.at ? new Date(r.at).toLocaleString() : ""}</span></li>)}</ul>}
            </div>
          )}
          {tool === "figures" && <FiguresPanel project={{ ...project, draft }} onProject={adopt} chapter={typeof part === "number" ? part : 0} />}
          {tool === "review" && <ReviewPanel project={project} onProject={(data) => setProject(data)} onRevise={(text) => { setTool("ai"); reviseWith(text); }} busy={Boolean(busy)} />}
          {tool === "refs" && <ReferencesPanel project={project} />}
          {tool === "sources" && <SourcesPanel project={project} onProject={adopt} onOpenChapter={(n) => { setPart(n - 1); setTool("edit"); }} />}
          {tool === "ebook" && <EbookPanel project={project} draft={draft} options={options} />}
          {tool === "share" && <SharePanel project={project} draft={draft} options={options} me={me} />}
          <CostCard runs={project.usage} title="AI cost for this project" />
        </div>
        <div className="wr-right">
          <div className="wr-zoom">
            <button type="button" className="icon small" onClick={() => setZoom((z) => Math.max(0.3, +(z - 0.1).toFixed(2)))} aria-label="Zoom out">−</button>
            <span>{Math.round(zoom * 100)}%</span>
            <button type="button" className="icon small" onClick={() => setZoom((z) => Math.min(1.4, +(z + 0.1).toFixed(2)))} aria-label="Zoom in">+</button>
          </div>
          <Preview project={previewProject} zoom={zoom} onPages={setPageCount} pagesRef={pagesRef} />
        </div>
      </div>
    </div>
  );
}

// --- Your details (asked before writing, so nothing is left as a placeholder) ---

const DETAIL_FIELDS = {
  book: [
    ["authors", "Author name(s)", "e.g. Dr A. Kumar"],
    ["affiliation", "Affiliation or institution (optional)", "e.g. Department of Economics, XYZ University"],
    ["acknowledgements", "People or organisations to thank in the preface (optional)", "e.g. My colleagues at the ABC Research Centre", true],
    ["dedication", "Dedication (optional)", "e.g. For my parents"],
  ],
  manuscript: [
    ["authors", "Author(s)", "e.g. A. Kumar, B. Singh"],
    ["affiliation", "Affiliations", "e.g. Department of Medicine, XYZ University, Delhi, India"],
    ["email", "Corresponding author's email", "name@university.edu"],
    ["funding", "Funding", "e.g. Grant 123 from the ABC Council, or: No external funding", true],
    ["ethics", "Ethics approval and consent", "e.g. Approved by the XYZ ethics committee (ref. 2025/14); written consent from all participants", true],
    ["conflicts", "Conflicts of interest", "e.g. None declared"],
    ["data_availability", "Data availability", "e.g. Available from the corresponding author on request", true],
    ["contributions", "Author contributions", "e.g. AK designed the study; BS analysed the data", true],
    ["acknowledgements", "Acknowledgements", "e.g. We thank the staff of the ABC clinic", true],
  ],
};

function DetailsStep({ mode, options, set, update, sources, asking, setAsking, canAsk }) {
  const facts = options.facts || [];
  const key = [mode, options.type || options.book_type, options.topic.trim(), options.brief.trim().length, sources.length].join("|");
  async function ask() {
    setAsking((old) => ({ ...old, busy: true, error: null }));
    try {
      const data = await api("/api/writer/questions", { method: "POST", json: { mode, options, sources } });
      update((old) => {
        const answers = Object.fromEntries((old.facts || []).map((f) => [f.question, f.answer]));
        const fresh = data.questions.map((q) => ({ question: q.question, example: q.example, answer: answers[q.question] || "" }));
        const kept = (old.facts || []).filter((f) => f.answer.trim() && !fresh.some((q) => q.question === f.question));
        return { ...old, facts: [...fresh, ...kept].slice(0, 12) };
      });
      setAsking({ busy: false, key, error: null, usage: data.usage });
    } catch (failure) {
      setAsking((old) => ({ ...old, busy: false, key, error: failure }));
    }
  }
  // Ask once on arriving here, and again when the topic, type or material changed.
  useEffect(() => {
    if (canAsk && asking.key !== key && !asking.busy) ask();
  }, [key, canAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  const setFact = (index, answer) => set({ facts: facts.map((f, i) => (i === index ? { ...f, answer } : f)) });
  return (
    <div>
      <p className="lead">The AI never invents personal details or leaves placeholders such as [Author Name]. Give the details the {mode} needs here; anything left blank is left out of the text.</p>
      <div className="two-col">
        {DETAIL_FIELDS[mode].map(([field, label, example, long]) => (
          <label key={field} className={long ? "span2" : ""}>{label}
            {long
              ? <textarea rows={2} value={options[field] || ""} onChange={(e) => set({ [field]: e.target.value })} placeholder={example} />
              : <input type={field === "email" ? "email" : "text"} value={options[field] || ""} onChange={(e) => set({ [field]: e.target.value })} placeholder={example} />}
          </label>
        ))}
      </div>
      <h3 className="wr-h">Questions about your {mode}</h3>
      <p className="field-note">Facts the AI can't find in your topic or material. Answer what you can; unanswered ones are left out, never guessed.</p>
      {asking.busy && <p className="muted-text"><span className="job-orb small" aria-hidden="true" /> Working out what the AI needs to know…</p>}
      <ErrorNote error={asking.error} />
      <div className="wr-facts">
        {facts.map((f, i) => (
          <label key={`${f.question}-${i}`}>{f.question}
            <textarea rows={2} value={f.answer} onChange={(e) => setFact(i, e.target.value)} placeholder={f.example ? `e.g. ${f.example}` : "Your answer"} />
          </label>
        ))}
      </div>
      {!asking.busy && !asking.error && asking.key === key && !facts.length && <p className="muted-text">Nothing else is needed: your topic and material cover it.</p>}
      <div className="actions">
        <button type="button" onClick={ask} disabled={asking.busy || !canAsk}><Icon name="sparkles" /> {facts.length ? "Ask again" : "Ask what's missing"}</button>
      </div>
    </div>
  );
}

// --- Book length ---

/** "About 50,000 words: 10 chapters of about 5,000 words, each written in 3 steps." */
function bookSize(options) {
  const form = bookForm(options.book_type);
  const label = chapterLabel(options.book_type).toLowerCase();
  const chapters = Math.min(MAX_CHAPTERS, Math.max(MIN_CHAPTERS, Number(options.chapters) || 8));
  if (form === "comic") {
    const pages = comicPages(options);
    return `${chapters * pages} pages: ${chapters} ${label}s of ${pages} pages, one picture per page.`;
  }
  const each = chapterWords(options);
  const parts = partsOf(unitsPerChapter(options), each, form).length;
  return `About ${(each * chapters).toLocaleString()} words: ${chapters} ${label}s of about ${each.toLocaleString()} words${parts > 1 ? `, each written in ${parts} steps` : ""}.`;
}

function BookLength({ options, set, form, me }) {
  const label = chapterLabel(options.book_type);
  const chapters = Math.min(MAX_CHAPTERS, Math.max(MIN_CHAPTERS, Number(options.chapters) || 8));
  const calls = form === "comic" ? 0 : chapters * partsOf(unitsPerChapter(options), chapterWords(options), form).length;
  return (
    <>
      <div className="wr-grid4">
        <NumberField label={`${label}s`} value={options.chapters} min={MIN_CHAPTERS} max={MAX_CHAPTERS} onChange={(v) => set({ chapters: v })} />
        {form === "comic"
          ? <NumberField label="Pages per chapter" value={options.pages_per_chapter} min={2} max={20} onChange={(v) => set({ pages_per_chapter: v })} />
          : <NumberField label="Book length (words)" value={options.total_words} min={MIN_BOOK_WORDS} max={MAX_BOOK_WORDS} step={1000} onChange={(v) => set({ total_words: v })} />}
      </div>
      <p className="muted-text">
        {bookSize(options)}
        {form === "comic" && ` At most ${MAX_COMIC_PAGES} pages in all.${me?.services?.ai_images === false ? " AI pictures are switched off on this server, so you'll get the script only." : ""}`}
        {calls > 12 && ` Long books take a while (about ${Math.max(1, Math.round((calls * 25) / 60))} minutes): keep this page open while it writes.`}
      </p>
    </>
  );
}

// --- The page ---

export default function Writer({ me, active }) {
  const [view, setView] = useState("start");
  const [mode, setMode] = useState("manuscript");
  const [step, setStep] = useState(0);
  const [options, setOptions] = useState(blankOptions("manuscript"));
  const [sources, setSources] = useState([]);
  const [extraRefs, setExtraRefs] = useState([]);
  const [research, setResearch] = useState({ busy: false });
  const [asking, setAsking] = useState({ busy: false, key: "", error: null, usage: null });
  const [project, setProject] = useState(null);
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState("");
  const set = (patch) => setOptions((old) => ({ ...old, ...patch }));

  const loadProjects = () => api("/api/manuscripts").then(setProjects).catch(setError);
  useEffect(() => {
    if (!active) return;
    loadProjects();
    let wanted = null;
    try {
      wanted = sessionStorage.getItem(MANUSCRIPT_OPEN_KEY);
      sessionStorage.removeItem(MANUSCRIPT_OPEN_KEY);
    } catch { /* storage off */ }
    if (wanted) open(wanted);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  function start(kind) {
    setMode(kind);
    setOptions(blankOptions(kind));
    setSources([]);
    setExtraRefs([]);
    setResearch({ busy: false });
    setAsking({ busy: false, key: "", error: null, usage: null });
    setStep(1);
    setView("wizard");
    setError(null);
  }

  async function open(id) {
    setError(null);
    try {
      const data = await api(`/api/manuscript/${id}`);
      setProject(data);
      setView(data.status === "ready" ? "workspace" : "writing");
      if (data.status !== "ready") follow(data);
    } catch (failure) {
      setError(failure);
    }
  }

  async function follow(current) {
    announceTask("/manuscript", "running");
    let data = current;
    let retries = 0;
    let waits = 0;
    let dropped = 0;
    let lastDone = -1;
    try {
      while (data.status === "writing") {
        try {
          data = await api(`/api/manuscript/${data.id}/step`, { method: "POST" });
          dropped = 0;
        } catch (failure) {
          // The request itself failed (network, or the server stopped it at its time limit):
          // the step is still there, so wait and ask again a few times before giving up.
          if (dropped >= 5) throw failure;
          dropped += 1;
          setProject({ ...data, status: "writing", progress: { ...data.progress, label: `The connection dropped, trying again in 20 seconds (${dropped} of 5)` } });
          await wait(20_000);
          continue;
        }
        // The free Gemini limit for this minute is used up: wait until it renews, then carry on
        // (as often as needed; a daily limit has no retry_after and stops with its message).
        if (data.status === "failed" && data.retry_after && waits < 240) {
          waits += 1;
          for (let left = Math.ceil(data.retry_after) + 2; left > 0; left -= 1) {
            setProject({ ...data, status: "writing", progress: { ...data.progress, label: `The free AI limit for this minute is reached. Carrying on by itself in ${left} s` } });
            await wait(1000);
          }
          data = { ...data, status: "writing" };
          continue;
        }
        // Google's models are sometimes briefly overloaded: wait and carry on from the same step.
        if (data.status === "failed" && retries < 6 && /busy|high demand|overloaded|try again|rate limit|quota|timed out|time limit|503|504|429/i.test(`${data.error} ${data.hint}`)) {
          retries += 1;
          const seconds = Math.min(60, 10 * retries);
          setProject({ ...data, status: "writing", progress: { ...data.progress, label: `The AI is busy, trying again in ${seconds} seconds (${retries} of 6)` } });
          await wait(seconds * 1000);
          data = { ...data, status: "writing" };
          continue;
        }
        if (data.status === "writing") {
          retries = 0;
          waits = 0;
        }
        setProject(data);
        // No progress means another request still holds the step (for up to a minute): poll gently.
        if (data.status === "writing") await wait(data.progress.done === lastDone ? 4000 : 400);
        lastDone = data.progress.done;
      }
      if (data.status === "ready") {
        setView("workspace");
        setNotice(data.mode === "book" ? "Your book is written. Edit it on the left; the pages update on the right." : "Your manuscript is written. Edit it on the left; the pages update on the right.");
        loadProjects();
      }
    } catch (failure) {
      setError(failure);
    } finally {
      announceTask("/manuscript", "done");
    }
  }

  async function write() {
    setError(null);
    try {
      const data = await api("/api/manuscripts", { method: "POST", json: {
        mode, options: { ...options, style_chosen: true }, sources, research_id: research.id, selected: research.selected || [], extra_references: extraRefs,
      } });
      setProject(data);
      setView("writing");
      follow(data);
    } catch (failure) {
      setError(failure);
    }
  }

  async function remove(item) {
    if (!window.confirm(`Delete "${item.title}"? This can't be undone.`)) return;
    await api(`/api/manuscript/${item.id}`, { method: "DELETE" }).catch(setError);
    loadProjects();
  }

  const form = mode === "book" ? bookForm(options.book_type) : "nonfiction";
  const creative = form !== "nonfiction";
  const canNext = step === 1 ? Boolean(options.topic.trim()) : true;
  const selectedCount = research.selected?.length || 0;
  const noGemini = !me.services.gemini;

  if (view === "workspace" && project) {
    return <Workspace key={project.id} initial={project} me={me} onClose={() => { setView("start"); loadProjects(); }} />;
  }

  return (
    <section>
      <PageHeader eyebrow="Manuscript & Book Writer" title={view === "writing" ? "Writing…" : "Write a manuscript or a book"}
        lead="Research real published work, add your own evidence, choose the voice and the page layout. The AI writes it step by step; then you edit it beside a live, page-by-page preview." />
      {noGemini && <p className="note note-warn">Writing needs the Gemini key on this server. Ask your administrator to set GEMINI_API_KEY.</p>}
      <ErrorNote error={error} />
      <SuccessNote>{notice}</SuccessNote>

      {view === "writing" && project && (
        <div className="card job-card" role="status" aria-live="polite">
          <div className="job-head">
            <span className="job-orb" aria-hidden="true" />
            <div>
              <h2>{project.mode === "book" ? "Writing your book" : "Writing your manuscript"}</h2>
              <p className="muted-text">{project.status === "failed" ? "Stopped." : `${project.progress.label || "Working"}…`}</p>
            </div>
          </div>
          <div className="wr-progress"><span style={{ width: `${Math.round((100 * project.progress.done) / Math.max(1, project.progress.total))}%` }} /></div>
          <p className="muted-text">Step {Math.min(project.progress.done + 1, project.progress.total)} of {project.progress.total}. Keep this page open: each step takes 10–40 seconds. You can use other pages meanwhile.</p>
          {project.status === "failed" && (
            <>
              <ErrorNote error={{ message: project.error, hint: project.hint }} />
              <div className="actions"><button className="primary" onClick={() => follow({ ...project, status: "writing" })}>Continue writing</button></div>
            </>
          )}
          <CostCard runs={project.usage} title="AI cost so far" />
        </div>
      )}

      {view === "start" && (
        <>
          <div className="wr-kinds">
            <button type="button" className="wr-kind card" onClick={() => start("manuscript")}>
              <Icon name="doc" size={30} />
              <strong>Manuscript</strong>
              <span>A journal article: original research, review, case report and more, following a target journal's rules.</span>
            </button>
            <button type="button" className="wr-kind card" onClick={() => start("book")}>
              <Icon name="list" size={30} />
              <strong>Book</strong>
              <span>A full book with chapters, preface, glossary and references, with your page size, margins and page numbering.</span>
            </button>
          </div>
          <div className="card">
            <h2>Your projects</h2>
            {projects === null ? <p className="muted-text">Loading…</p> : projects.manuscripts.length === 0 ? <p className="muted-text">Nothing yet. Projects are kept {projects.keep_days} days after their last change.</p> : (
              <ul className="wr-projects">
                {projects.manuscripts.map((m) => (
                  <li key={m.id}>
                    <span className="badge muted">{m.mode === "book" ? "Book" : "Manuscript"}</span>
                    <button type="button" className="link-button" onClick={() => open(m.id)}>{m.title || "Untitled"}</button>
                    <span className="muted-text">{m.status === "ready" ? `${m.word_count.toLocaleString()} words` : m.status} · {new Date(m.updated_at).toLocaleDateString()}</span>
                    <button type="button" className="icon small" aria-label={`Delete ${m.title}`} onClick={() => remove(m)}><Icon name="trash" size={14} /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {view === "wizard" && (
        <div className="card">
          <ol className="wr-steps">
            {STEPS.map((label, index) => (
              <li key={label} className={index === step ? "active" : index < step ? "done" : ""}>
                <button type="button" disabled={index === 0 || (index > 1 && !options.topic.trim())} onClick={() => setStep(index)}>{index + 1}. {label}</button>
              </li>
            ))}
          </ol>

          {step === 1 && (
            <div>
              <div className="segmented">
                <button type="button" className={mode === "manuscript" ? "on" : ""} onClick={() => start("manuscript")}>Manuscript</button>
                <button type="button" className={mode === "book" ? "on" : ""} onClick={() => start("book")}>Book</button>
              </div>
              {mode === "book" && (
                <label>Kind of book
                  <select value={options.book_type} onChange={(e) => set({ book_type: e.target.value, voice: defaultVoice(e.target.value) })}>
                    {BOOK_GROUPS.map((group) => (
                      <optgroup key={group} label={group}>
                        {Object.entries(BOOK_TYPES).filter(([, t]) => t.group === group).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </label>
              )}
              {creative && <p className="muted-text">{FORM_NOTES[form]}</p>}
              <label htmlFor="wr-topic">{mode !== "book" ? "What is the manuscript about?" : creative ? (form === "poetry" ? "What are the poems about?" : "What is the story about?") : "What is the book about?"}</label>
              <textarea id="wr-topic" rows={3} value={options.topic} onChange={(e) => set({ topic: e.target.value })}
                placeholder={mode !== "book" ? "e.g. Effect of vitamin D supplementation on glycaemic control in type 2 diabetes"
                  : creative ? (form === "poetry" ? "e.g. Monsoon, memory and leaving home" : "e.g. A young dragon rider in a desert kingdom discovers the last dragon egg is hidden inside the royal palace")
                    : "e.g. Antimicrobial resistance in South Asia: causes, surveillance and stewardship"} />
              <label htmlFor="wr-brief">Anything else the AI should know? (optional)</label>
              <textarea id="wr-brief" rows={3} value={options.brief} onChange={(e) => set({ brief: e.target.value })}
                placeholder={creative ? "Characters, setting, the ending you want, the tone, what to include or avoid" : "Your angle, key findings, the argument, what to include or avoid"} />
              {mode === "manuscript" ? (
                <div className="two-col">
                  <label>Article type<select value={options.type} onChange={(e) => set({ type: e.target.value })}>{Object.entries(ARTICLE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                  <label>Length<select value={options.length} onChange={(e) => set({ length: e.target.value })}><option value="short">Short (1,500–2,500 words)</option><option value="standard">Standard (3,000–4,500)</option><option value="long">Long (5,000–7,000)</option></select></label>
                  <label className="span2">Target journal's web page or author guidelines (optional)
                    <input value={options.journal_url} onChange={(e) => set({ journal_url: e.target.value })} placeholder="https://journal.example.org/authors" />
                  </label>
                </div>
              ) : (
                <>
                  <div className="two-col">
                    <label>Book name<input value={options.book_name} onChange={(e) => set({ book_name: e.target.value })} placeholder="Leave blank to let the AI suggest one" /></label>
                    <label>Subtitle<input value={options.subtitle} onChange={(e) => set({ subtitle: e.target.value })} /></label>
                    <label>Readers<input value={options.audience} onChange={(e) => set({ audience: e.target.value })} placeholder={creative ? "e.g. adults who love epic fantasy" : "e.g. postgraduate students and clinicians"} /></label>
                    {form === "story" ? (
                      <label>Narration<select value={options.narration} onChange={(e) => set({ narration: e.target.value })}>{Object.entries(NARRATIONS).map(([k, n]) => <option key={k} value={k}>{n.label}</option>)}</select></label>
                    ) : <span />}
                    <label>Publisher<input value={options.publisher} onChange={(e) => set({ publisher: e.target.value })} /></label>
                    <label>ISBN (optional)<input value={options.isbn} onChange={(e) => set({ isbn: e.target.value })} /></label>
                  </div>
                  <BookLength options={options} set={set} form={form} me={me} />
                  {creative ? (
                    <div className="wr-toggles">
                      {form === "story" && <Toggle label="Prologue" checked={options.prologue} onChange={(v) => set({ prologue: v })} />}
                      {form === "story" && <Toggle label="Epilogue" checked={options.epilogue} onChange={(v) => set({ epilogue: v })} />}
                      {form !== "poetry" && <Toggle label={form === "script" ? "Cast of characters page" : "Characters page"} checked={options.cast} onChange={(v) => set({ cast: v })} note="names and a spoiler-free line each" />}
                      {form === "poetry" && <Toggle label="A note from the poet" checked={options.preface} onChange={(v) => set({ preface: v })} />}
                    </div>
                  ) : (
                  <div className="wr-toggles">
                    <Toggle label="Preface" checked={options.preface} onChange={(v) => set({ preface: v })} />
                    <Toggle label="Introduction" checked={options.introduction} onChange={(v) => set({ introduction: v })} />
                    <Toggle label="Concluding chapter" checked={options.conclusion} onChange={(v) => set({ conclusion: v })} />
                    <Toggle label="Glossary" checked={options.glossary} onChange={(v) => set({ glossary: v })} />
                    <Toggle label="Learning objectives" checked={options.learning_objectives} onChange={(v) => set({ learning_objectives: v })} />
                    <Toggle label="Key points" checked={options.key_points} onChange={(v) => set({ key_points: v })} />
                    <Toggle label="Chapter summaries" checked={options.chapter_summary} onChange={(v) => set({ chapter_summary: v })} />
                    <Toggle label="Review questions" checked={options.review_questions} onChange={(v) => set({ review_questions: v })} />
                    <Toggle label="Case studies" checked={options.case_studies} onChange={(v) => set({ case_studies: v })} />
                    <Toggle label="References after each chapter" checked={options.references_placement === "chapter"} onChange={(v) => set({ references_placement: v ? "chapter" : "book" })} />
                  </div>
                  )}
                </>
              )}
            </div>
          )}
          {step === 2 && <ProofMaterial creative={creative} sources={sources} setSources={setSources} extraRefs={extraRefs} setExtraRefs={setExtraRefs} />}
          {step === 3 && (creative
            ? <p className="note">No research is needed for this kind of book: it is written from your idea, your brief and your notes. Choose <strong>Next</strong>.</p>
            : <Research mode={mode} topic={options.topic} from={options.from} to={options.to} onRange={set} state={research} setState={setResearch} />)}
          {step === 4 && (
            <DetailsStep mode={mode} options={options} set={set} update={setOptions} sources={sources} asking={asking} setAsking={setAsking} canAsk={!noGemini && Boolean(options.topic.trim())} />
          )}
          {step === VOICE_STEP && (
            <div>
              <label>Writing voice</label>
              <div className="wr-voices">
                {/* Creative voices (novelist, script writer...) first for creative books; manuscripts don't get them. */}
                {(creative ? [...VOICES.filter((v) => v[3]), ...VOICES.filter((v) => !v[3])] : VOICES.filter((v) => mode === "book" || !v[3])).map(([key, label, note]) => (
                  <button key={key} type="button" className={`wr-voice${options.voice === key ? " on" : ""}`} onClick={() => set({ voice: key })}>
                    <strong>{label}</strong><small>{note}</small>
                  </button>
                ))}
              </div>
              <div className="two-col">
                {!creative && <label>Citation style<select value={options.style} onChange={(e) => set({ style: e.target.value })}>{Object.entries(STYLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
                {mode === "manuscript" && (
                  <label>Figures<select value={options.figures} onChange={(e) => set({ figures: e.target.value })}>
                    <option value="auto">Charts, diagrams and free photos</option><option value="charts">Only charts and diagrams</option><option value="free">Only openly licensed photos</option><option value="none">No figures</option>
                  </select></label>
                )}
              </div>
              <h3 className="wr-h">{mode === "book" ? "Book layout" : "Page layout"}</h3>
              <LayoutPanel mode={mode} layout={options.layout} onChange={(layout) => set({ layout })} />
              <div className="note">
                <strong>Ready to write.</strong> {creative ? "" : `${selectedCount} researched title${selectedCount === 1 ? "" : "s"} selected, `}{sources.length} file{sources.length === 1 ? "" : "s"} or link{sources.length === 1 ? "" : "s"} of {creative ? "notes" : "proof material"}.
                {mode === "book" ? ` ${bookSize(options)}` : ""}
                {!creative && selectedCount === 0 && sources.length === 0 && " Add research or proof material first, so the text has real evidence."}
                {(options.facts || []).length > 0 && ` ${(options.facts || []).filter((f) => f.answer.trim()).length} of ${options.facts.length} questions about your details answered; unanswered ones are left out of the text, never written as placeholders.`}
                {!options.authors.trim() && " No author name given, so the text won't name one (add it in Your details)."}
              </div>
            </div>
          )}

          <div className="actions wr-nav">
            <button type="button" onClick={() => (step <= 1 ? setView("start") : setStep(step - 1))}>Back</button>
            {step < VOICE_STEP && <button type="button" className="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>{step === 3 && !creative && !research.results ? "Skip research" : "Next"}</button>}
            {step === VOICE_STEP && <button type="button" className="accent" disabled={noGemini || (!creative && !selectedCount && !sources.length && !options.brief.trim())} onClick={write}><Icon name="sparkles" /> Write the {mode}</button>}
          </div>
          <CostCard runs={[research.usage, asking.usage].filter(Boolean)} title="AI cost so far" />
        </div>
      )}
    </section>
  );
}
