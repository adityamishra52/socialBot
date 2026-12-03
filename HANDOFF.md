# Handoff (2026-11-15)

Read this first when you continue. Project rules and layout are in [CLAUDE.md](CLAUDE.md); setup is in [README.md](README.md).

## Where things are

- **Live site:** https://social-bot-ten.vercel.app (Vercel deploys every push to `main` in about 30–40 s).
- **Repo:** `git@github.com:adityamishra52/socialBot.git`, branch `main`. Push with the SSH alias `github-personal` (the other aliases are other accounts).
- **Local secrets:** `.env` in the project folder (git-ignored). Vercel has its own copy under Settings → Environment Variables; add new variables there too, then redeploy the **newest** deployment (or push).
- **Old version:** the Python/Flask backend and old Vite frontend are in `_legacy/` on this PC only.

## What was done

1. **Rebuilt as one TanStack Start app on Vercel** (no separate backend, no AWS, no Redis). API = `src/routes/api/$.ts` → `src/server/app.ts`.
2. **MongoDB only:** records zipped into a binary field; images/videos stored as gzip chunks; uploads go in 3 MB pieces (Vercel's 4.5 MB body limit).
3. **7-day auto-delete** with MongoDB TTL indexes: posts, reels, campaigns, email templates, manuscripts, books, research, bot runs and all files. **AI cost records are kept**; History shows the all-time AI cost.
4. **Gemini lite only, with fallbacks:** `gemini-3.1-flash-lite` → `gemini-3.1-flash-lite-preview` → `gemini-flash-lite-latest` (3.5) → `gemini-3.5-flash-lite` → `gemini-2.5-flash-lite` (not available to this key). Busy (503/429) or retired (404) models move on; the writer retries a busy step itself. TTS `gemini-3.8-flash-lite-tts`; images `gemini-3.1-flash-lite-image`.
5. **Manuscript & Book Writer** (`src/client/pages/Writer.jsx`, `src/server/writer.ts`, `routes-manuscript.ts`):
   - Manuscript or Book → topic & details → proof material (PDF/Word/ZIP/Excel/text read in the browser; links, GitHub repos, ISBNs) → research → voice & layout → step-by-step writing → editor (left) + paged preview (right).
   - Research: PubMed, Europe PMC, Crossref, Semantic Scholar, OpenAlex, arXiv, DOAJ, Open Library, date range, up to 100 titles; **Select all / Unselect all**; **Research deeper** (5 more specific queries + citation chasing of ticked titles, up to 100 more, marked New). Service names are never shown.
   - Voices: AI, Researcher, Professor, Industry expert, Student, Clinician, Science communicator.
   - Book layout: page size (A4, A5, B5, Letter, 6×9, 5.5×8.5, 5×8, Royal, Crown, custom), margins incl. mirrored inside/outside and gutter, page-number position and start, roman front matter, chapters on odd pages, running headers, title/copyright/contents pages, font, size, spacing.
   - Word export and Print/PDF from the same layout; AI revise + undo; three-reviewer quality review (reviewers see citations as (Author, year) with the reference list, and advice calling real citations "placeholders" or "[R#]" is dropped, `wrongAboutPlaceholders`); references are tidied whenever shown (`tidyReference` in `render.ts`: parallel titles/names in another script dropped so the PDF has no "???", full names split, ALL-CAPS/lower-case fixed, publisher addresses and "X–X" pages cleaned); the book outline marks `off_topic` references (keyword-only matches), which chapters and revisions never cite; the glossary is defined from the sentences that use each term; figures (from your spreadsheet, charts/diagrams from the text, free Openverse photos, uploads); BibTeX/RIS export.
   - Short chapters no longer fail the book: they're kept with a note to expand them with Revise.
   - **Book types, voices, length and Sources (2026-12-03).** Ported from RytXPress (`manuscriptweb/Manuscript_Writer`, `bookwriter.py`) and extended. Owner's answers (asked before building): a Sources tab **inside each book only** (no global library); books **up to 100,000 words**; comics are a **script plus one AI picture per page**; add **all four groups** of new types.
     - Types (`src/shared/bookTypes.ts`, shared by the wizard and the prompts): Non-fiction and academic (6) · History and life stories (History, Biography / memoir, Self-help, Historical fiction) · Fiction (RytXPress's 10: romance, fantasy, dragon, dark fantasy, paranormal romance, horror, mythology, fairy tale, sci-fi, mystery) · Novels and humour (literary, comedy, crime, adventure, young adult, children's, short stories) · Scripts, comics and poetry (screenplay, stage play, comics, poetry). Each has a `form`: nonfiction, story, script, poetry or comic.
     - Voices: the 7 before plus Historian, Journalist, Novelist, Storyteller, Script writer, Comedy writer, Poet, Children's author; narration (first person, close third, omniscient, alternating) for stories. Manuscripts don't show the creative voices.
     - Length: the author sets the whole book (3,000–100,000 words, 2–30 chapters); each chapter's share is written **in parts of about 1,800 words** (`partsOf`, one step each, continuing from the last paragraph), then up to **2 lengthening calls** if still under 85% (`extendChapter`), then a warning under 75%. 50,000 words in 10 chapters = 10 × 3 calls.
     - Creative books (`src/server/story.ts`): story outline (summary, setting, characters with a spoiler-free intro and a look, chapter beats) → parts of scenes / script scenes / poems / comic pages, each told the earlier chapters' recaps and how the text it continues ends → blurb, optional prologue, epilogue, characters page, poet's note. No research or citations. The text stays plain paragraphs; `src/shared/bookFormat.ts` gives them their look in the preview, Word, EPUB and PDF (scene breaks, screenplay cues/dialogue/transitions, verse line breaks, comic panels and balloons). Comic page pictures: the lite image model, text-free, 2 per step, at most 40 pages (`drawComicPages`); needs AI images on.
     - **Sources tab** (workspace, books): your own sources (files, links, notes, books by ISBN) and the research references, each with the chapters it matches (`src/shared/sourceMatch.ts`, word overlap, no AI) or is cited in; add or remove your own sources later (`POST/DELETE /api/manuscript/:id/sources`), which Revise with AI then uses, best-matching first.
   - **Publish (Kindle, Play, D2D)** (workspace tab, books): a publishing kit for Amazon KDP, Google Play Books and Draft2Digital, one by one or in one ZIP: EPUB 3 (passes W3C EPUBCheck 5.4.0 with 0 errors and 0 warnings), a print-ready text PDF typeset from the Book layout (embedded open fonts, contents links, bookmarks; Hindi and other joining scripts use Print / PDF instead), the 1600 × 2560 front cover JPG, Word, an AI store listing (description, 7 keywords, BISAC-style category suggestions, audience, author bio from the author's own details) and upload steps, with KDP's paperback margin check. 6 × 9 and the other inch sizes are now exact.
   - **Share on social** (workspace tab): platforms take pictures and text, not book files, so it posts a carousel (title card or your real cover, what readers will learn, quotes checked word for word against the text) with a post per platform; download the images or post to LinkedIn, Facebook and Instagram.
6. **Banner & Poster Studio** (`/banner`; `src/client/pages/BannerStudio.jsx`, `src/client/lib/banner.js`, `src/server/banner.ts`, `routes-banner.ts`): festival/greeting, creative, research, marketing and event banners in 6 sizes, 7 art styles, colour moods, any language. AI writes the words and 1–3 concepts; pictures come from the lite image model (text-free), a free openly licensed photo (credit added to the caption) or an upload; words are drawn in real fonts and stay editable. Download PNG/JPG or post.
   - **The Gemini key's free tier allows 0 requests to `gemini-3.1-flash-lite-image`** (429 `limit: 0`), so AI pictures (here and in Compose / Site to Post) need billing turned on in Google AI Studio. Until then the app says so plainly and banners fall back to free photos.
7. **JavaScript-built sites** (React/Vue, e.g. the portfolio) are read through Jina Reader (`JINA_API_KEY` in `.env`; `READER_FALLBACK=off` disables it).
   - **Page screenshots** (2026-11-16): the Python version took them with Playwright, which Vercel can't run, so the rebuild had none (`screenshot: null`). Jina now takes them (`web.pageScreenshot`: the first screen and the whole page, 1280 wide, in parallel, 22 s budget; `SCREENSHOTS=off` disables). They're stored in `files` and given to the browser as signed same-origin links. **Site to Post:** the lite model looks at the whole-page screenshot (`shots.ts` `planShots`, under $0.001) and returns up to 3 parts of the page (`box_2d`), a kicker and headline for each, the pop-ups it sees and the brand colour; `lib/shots.js` draws each part in a browser frame under the headline (real fonts), moves parts clear of pop-ups, skips blank parts (late-loading pictures), falls back to the most detailed parts of the page, and adds the plain top of the page. Enhance has "Remove pop-ups & cookie banners". **Site to Reel:** the browser scene scrolls the real page; a page with no pictures of its own uses its first screen as its picture. **Linked pages** ("also read two linked pages") are photographed too, while they're read (`readSite(..., { shots: true })`, bytes in `capture`, stored by `readSiteWithShots`): the reel clicks through to the real linked page and scrolls it, and Site to Post adds one post per linked page (its top, under its own title, its address in the frame). notion.com with two linked pages took about 20 s, vercel.com about 8 s.
8. **Scheduled work** (bots, email batches) runs from `/api/cron/tick` with `CRON_SECRET` — daily on Vercel Hobby; for more often, use cron-job.org with `?key=CRON_SECRET`. Bots make image posts only (reels are recorded in the browser).
9. Ideas from the Rytxpress skills (G:\Shared drives\Website\Website Testing\Rytxpress): multi-database search and de-duplication, section-writing guidance, reviewer personas, data-to-figure, citation export.

## Checked

- 80 unit tests pass (`npm test`, incl. `tests/bookwriter.test.ts`: a 50,000-word book's chapter in 3 parts, lengthening, a novel's recaps, script/poem/comic layout); type-check and build pass.
- Locally: API, uploads, research (99–100 titles), deeper research (+100, no duplicates), book preview pagination, Word export, all pages render.
- Against the real services: Atlas connection and TTL indexes; Gemini key and every lite model; reading the portfolio through Jina.

## Not yet verified (needs the user signed in)

- A full manuscript and a full book written end to end on the live site after the latest fixes.
- The new book types with the real AI: a novel, a screenplay, a poetry collection and a comic (page pictures need billing on the image model), and a long (50,000+ word) book's timing.
- Posting to LinkedIn, Facebook and Instagram (needs the user's tokens in Settings); Instagram/Facebook fetching images and reels from `/api/public/file/…`.
- Email: test send and a small campaign over Gmail SMTP.
- Site to Reel with the portfolio on the live site.
- Site to Post / Site to Reel screenshots end to end while signed in (checked locally: capture of vercel.com, wikipedia.org and notion.com, the real AI plan, and drawing the post images and the reel's browser scene from them).
- Banner Studio on the live site while signed in (checked locally with stubbed replies: plan → picture fallback → free photos → editing → PNG export).
- Check that `JINA_API_KEY` and `CRON_SECRET` are set on Vercel.

## Ideas for next steps

- Price for `gemini-3.1-flash-lite-image` (currently shown as "price unknown").
- Optional: a "Load more" for research beyond 400 titles, or saving research lists to reuse.
