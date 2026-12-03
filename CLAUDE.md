# Social Autopost: project notes

One TanStack Start app (React 19, Vite, Nitro) deployed to Vercel. Writes posts, reels, banners/posters, emails, manuscripts and books with Gemini **lite** models and publishes to LinkedIn, a Facebook Page and Instagram. Multi-user. MongoDB is the only storage (no S3, no Redis). The old Python/Flask + Vite version lives in `_legacy/` (git-ignored, reference only).

## Layout

- `src/routes/`: TanStack file routes. `__root.tsx` (document, CSS), `index.tsx` and `$.tsx` render the dashboard (`ssr: false`), `api/$.ts` sends every `/api/*` request to `src/server/app.ts`.
- `src/client/`: the dashboard (JSX). `App.jsx` is the shell; pages stay mounted so long jobs keep running. `router.jsx` maps the old `{path, navigate, Link}` API onto TanStack Router. `api.js` (same-origin fetch, `uploadFile` in 3 MB pieces, `compressImage`; `api("/api/image", {form})` and `api("/api/reel/upload", {form})` are redirected to chunked uploads).
  - `pages/Writer.jsx`: Manuscript & Book Writer (wizard: type → topic & details → proof material → research → voice & layout; then the workspace: editor left, paged preview right; a book's "Sources" tab lists its own and researched sources with the chapters each fits and takes more of the author's own).
  - `lib/layout.js` (blocks for preview/print/Word), `lib/Preview.jsx` (pagination, page numbers, mirrored margins, running headers, TOC, `printPages`), `lib/exportDocx.js` (Word via `docx`), `lib/readfiles.js` (PDF via pdfjs, .docx via mammoth, ZIP via fflate, in the browser), `lib/images.js` (4:5 fitting, SVG→PNG, data-URL uploads).
  - `pages/BannerStudio.jsx` + `lib/banner.js`: Banner & Poster Studio. The AI writes the words and 1–3 picture concepts; the lite image model paints text-free artwork (or a free Openverse photo / the user's own picture); `drawBanner` sets the words on a canvas in Google Fonts (incl. Devanagari), so text is always spelled right and editable. Downloads PNG/JPG; posts through `/api/sitepost/publish`.
  - `lib/EbookPanel.jsx`: the book workspace's "Publish (Kindle, Play, D2D)" tab, a publishing kit for Amazon KDP, Google Play Books and Draft2Digital: EPUB 3 (`lib/exportEpub.js`, same blocks as preview/Word; nav + toc.ncx, `mimetype` stored first; passes W3C EPUBCheck), a print-ready PDF (`lib/exportPdf.js`: pdf-lib + fontkit typesetter following the Book layout, embedded subset open fonts from `@expo-google-fonts/*` via `lib/pdfFonts.js`, contents links and bookmarks; also the workspace toolbar's **PDF** download for books and manuscripts, incl. ruled tables; scripts that join letters such as Hindi fall back to the browser's Save as PDF), a 1600 × 2560 front cover drawn with `drawBanner` (`SIZES.ebook`, hidden on the Banner page), Word, the AI store listing (`/api/manuscript/:id/listing`, `src/server/listing.ts`) and upload steps (`lib/publishKit.js`, also the KDP paperback margin check and the kit ZIP). The stores need the author's own account, so uploading is manual. Inch page sizes in `PAGE_SIZES` are exact (KDP checks the PDF page size against the trim size).
  - `lib/SharePanel.jsx`: the writer's "Share on social" tool: a carousel (title card or the real cover, what readers will learn, verified quotes) drawn with `drawBanner`, captions per platform, posted through `/api/sitepost/publish`.
  - `reel/renderer.js`: Three.js reel renderer, recorded with MediaRecorder.
- `src/shared/`: used by both sides. `render.ts` (citations and reference styles: vancouver, ama, ieee, apa, harvard, chicago, mla; `renderManuscript`, `renderBook`, BibTeX/RIS), `charts.ts` (SVG charts/diagrams, `checkChart` refuses numbers not stated in the text, `suggestCharts` from a spreadsheet, Okabe–Ito palette), `sheets.ts` (CSV/XLSX rows without a library).
- `src/server/`:
  - `app.ts`: route table and dispatcher (`[method, path, "user"|"admin"|"public", handler]`), sessions, account/settings routes, `/api/cron/tick`. Other routes: `routes-social.ts`, `routes-email.ts`, `routes-admin.ts`, `routes-manuscript.ts`, `routes-banner.ts` (`/api/banner/plan`, `/art`, `/photo`; prompts in `banner.ts`), `routes-share.ts` (`/api/manuscript/:id/share`: posts announcing a book or manuscript; `share.ts` keeps only quotes found word for word in the text; `/api/manuscript/:id/listing`: a book's store listing, `listing.ts`).
  - `db.ts`: cached MongoClient, indexes, `pack`/`unpack` (non-query fields zipped into BSON Binary `z` as a real ZIP with `data.json`).
  - `files.ts`: images/videos/audio in `files` + gzip `file_chunks`; signed public links (`/api/public/file/<token>`) for Meta to fetch; range/streaming responses.
  - `gemini.ts`: lite-only model chain (`GEMINI_MODEL` must contain "lite"), retries on 404 to the next model, `requestJson`, lite TTS, optional image model, pricing, `trackUsage` (AsyncLocalStorage). `usage.ts`: `aiRun` saves each run to `ai_usage`.
  - `platforms.ts`: LinkedIn (text, images, video in steps), Facebook (Page token lookup, photos, video by URL), Instagram (containers in steps). `publish.ts`: publish jobs stored on the History record and advanced by later requests (`advancePublish`, locked with `locked_until`), never retried.
  - `research.ts`: PubMed, Europe PMC, Crossref, Semantic Scholar, OpenAlex, arXiv, DOAJ, Open Library with a date range, merged and ranked (`mergeWorks`); `publicWork` never shows service names.
  - `writer.ts`: manuscript plan → sections (2 per call) → finish; book outline → each chapter in parts of about 1,800 words (`writeChapter` with section indices, `extendChapter` when still short) → preface/conclusion/glossary; `revise` (creative books: `reviseCreative`; a long chapter or manuscript a part of about 1,500 words at a time: `revisionGroups`, the route keeps `revising` and `revisePart` does one part per request), three-persona `review`, `suggestFigures`.
  - `story.ts`: novels, short stories, screenplays, stage plays, poetry and comics (`outlineStory`, `writeStoryPart`, `finishStory`, `comicArtPrompt`); no research or citations. The runner is `writeBookStep` / `drawComicPages` in `routes-manuscript.ts`.
  - Shared: `shared/bookTypes.ts` (book types with their `form`, voices, narration, lengths: whole book up to 100,000 words, `chapterWords`, `partsOf`), `shared/bookFormat.ts` (how a creative book's paragraphs look in every output), `shared/sourceMatch.ts` (which sources fit which chapter, for the Sources tab and the prompts). `sources.ts`: web pages, GitHub repos, journal guidelines, ISBN lookup, Openverse images, drawn figures.
  - `reel.ts` (site reading, storyboard, captions), `generator.ts` (posts, analyze), `emailer.ts` (content model, escaped HTML), `mail.ts` (nodemailer), `campaigns.ts` (batch sending), `autopilot.ts` (bots, cron tick), `purge.ts`, `web.ts` (safe fetching, private-IP refusal, HTML parsing with htmlparser2).

## Commands

```bash
npm test
```

```bash
npm run build
```

```bash
npm run dev
```

## Rules that matter

- **Serverless:** no background threads. Long work is split into steps the browser drives (`/api/manuscript/:id/step`, `/api/manuscript/:id/revise/next`, `/api/email/campaigns/:id/step`, `/api/publish/job/:id`) or the cron tick runs. Keep each request under ~50 s (`maxDuration` 60).
- **Request bodies are limited to 4.5 MB on Vercel:** upload files with `uploadFile` (chunks), read proof material in the browser, never send many data-URL images in one request.
- **Gemini lite only.** Text models: 3.1-flash-lite, then 3.1-flash-lite-preview, flash-lite-latest, 3.5-flash-lite (busy 503/429 or retired 404 moves on; `gemini.generate`). Also TTS and the lite image model `gemini-3.1-flash-lite-image`). Never add non-lite models. `GEMINI_IMAGE_MODEL=off` switches images off; image buttons are hidden when `me.services.ai_images` is false.
- **Never invent references:** only records from research or added sources; `keepKnown` drops unknown `[R#]`.
- **No placeholders in books or manuscripts:** the wizard's "Your details" step asks for the author's details and AI questions (`/api/writer/questions`, `authorBlock`); missing facts are written out, never `[[gaps]]`. Any left are filled or rewritten in the `gaps` writing stage, and the editor's "Fill in details" (Revise with AI) replaces them (`src/shared/placeholders.ts`, `/api/manuscript/:id/fill`).
- **Research UI never names the services** searched.
- **Secrets:** use `registerSecret`/`redact`; never register `ADMIN_PIN`. Tokens are AES-GCM encrypted (`auth.ts`).
- **Per-user publishing:** only the user's own Meta/LinkedIn credentials (`configForUser`); server `FB_*`/`IG_*` values are never used.
- **Email:** never accept raw HTML; render through `emailer.renderHtml`. Every bulk email carries an unsubscribe link and `List-Unsubscribe` headers.
- **Don't retry publish calls automatically**, to avoid double posts.
- **Retention:** MongoDB TTL indexes (`db.ts` `ensureIndexes`) delete posts, templates, campaigns, manuscripts, research, bot runs and files (`expires_at`) after `HISTORY_DAYS` (7). Saving a template or manuscript pushes its files' `expires_at` back (`touchFiles`). `ai_usage`, users, connections, topics, bots and unsubscribes are kept.
- **JavaScript sites:** `web.renderedPage` (Jina Reader) is the fallback when a page's HTML has too little text; `readPage`, `readIssue`, `readJournal` and reel linked pages use it. `READER_FALLBACK=off` disables it.
- **Screenshots:** no headless browser, so `web.pageScreenshot` asks Jina for the first screen and the whole page (never fails the read; `SCREENSHOTS=off` disables). `readSite(url, followLinks, { shots: true })` photographs the page and each linked page while reading (bytes in `capture`, never sent to the browser); `routes-social.ts` `readSiteWithShots` stores them and returns relative signed links (same origin, so canvases aren't tainted). Site to Post: `shots.ts` (`planShots`, AI picks parts of the page, pop-ups, brand colour) → `client/lib/shots.js` (`screenshotPosts` draws the 4:5 posts). Words on post images are drawn in fonts, never by the image model.
- **Local settings:** `.env` (git-ignored) is loaded by `env.ts` when not on Vercel. Never commit it.
- Tests (`tests/`, `vitest.config.ts`) never touch the network or a database.

## Git

Push over SSH to `git@github-personal:adityamishra52/socialBot.git` (the `github-personal` alias signs in as adityamishra52), branch `main`.
