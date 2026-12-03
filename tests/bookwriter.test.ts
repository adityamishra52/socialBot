import { afterEach, describe, expect, it, vi } from "vitest";
import "../src/server/app";
import { writeBookStep } from "../src/server/routes-manuscript";
import { comicSection, outlineStory, outlineUnits, poemSection, scriptParagraphs } from "../src/server/story";
import { sectionWords } from "../src/server/writer";
import { BOOK_TYPES, VOICES, bareTitle, chapterLabel, chapterWords, comicPages, defaultVoice, partsOf, unitsPerChapter } from "../src/shared/bookTypes";
import { formatParagraph } from "../src/shared/bookFormat";
import { chaptersFor, rankSources, termCounts } from "../src/shared/sourceMatch";
import { buildBlocks } from "../src/client/lib/layout.js";

const reply = (body: any) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const answer = (data: any) => reply({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }], modelVersion: "gemini-3.1-flash-lite" });
/** `n` words as paragraphs of about 150 words. */
const paragraphs = (n: number) => Array.from({ length: Math.max(1, Math.ceil(n / 150)) }, (_, i) => "word ".repeat(Math.min(150, n - i * 150)).trim()).filter(Boolean);

describe("book types and voices", () => {
  it("has the RytXPress genres and the new groups, each with a direction", () => {
    for (const key of ["romance", "fantasy", "dragon", "dark_magic", "paranormal", "horror", "mythology", "imaginary", "scifi", "mystery",
      "history", "historical_fiction", "biography", "self_help", "literary", "comedy", "crime", "adventure", "young_adult", "children", "short_stories",
      "screenplay", "stage_play", "comic", "poetry", "textbook", "academic"]) {
      expect(BOOK_TYPES[key]?.direction.length, key).toBeGreaterThan(40);
    }
    for (const key of ["novelist", "scriptwriter", "storyteller", "comedy", "historian", "journalist", "poet", "children_author"]) expect(VOICES[key]?.direction).toBeTruthy();
    expect(defaultVoice("screenplay")).toBe("scriptwriter");
    expect(defaultVoice("romance")).toBe("novelist");
    expect(chapterLabel("stage_play")).toBe("Act");
    expect(chapterLabel("short_stories")).toBe("Story");
  });

  it("gives each chapter its share of the book's length, in parts of about 1,800 words", () => {
    const options = { book_type: "academic", chapters: 10, total_words: 50_000 };
    expect(chapterWords(options)).toBe(5000);
    expect(unitsPerChapter(options)).toBe(7);
    expect(partsOf(7, 5000)).toEqual([[0, 1], [2, 3, 4], [5, 6]]);
    expect(chapterWords({ book_type: "academic", chapters: 4, total_words: 999_999 })).toBe(12_000); // capped
    expect(chapterWords({ book_type: "academic", chapters: 8, words_per_chapter: 3000 })).toBe(3000); // older projects
    expect(comicPages({ book_type: "comic", chapters: 10, pages_per_chapter: 12 })).toBe(4); // at most 40 pages
  });
});

describe("a long book is written to its length", () => {
  afterEach(() => vi.unstubAllGlobals());
  const plan = { title: "T", subtitle: "", off_topic: [], chapters: Array.from({ length: 10 }, (_, i) => ({ title: `C${i + 1}`, summary: "s", sections: ["S1", "S2", "S3", "S4", "S5", "S6", "S7"], refs: [] })) };
  const project = () => ({
    mode: "book", sources: [], references: [], warnings: [], plan, cursor: 0, part: 0, topups: 0, stage: "write",
    options: { topic: "Soil", book_type: "academic", chapters: 10, total_words: 50_000, key_points: true },
    draft: { title: "T", chapters: [] as any[] },
  });

  /** A fake model that writes `share` of what it is asked for. */
  function fakeModel(share: number, prompts: string[]) {
    vi.stubGlobal("fetch", vi.fn(async (_url: any, init: any) => {
      const prompt: string = JSON.parse(init.body).contents[0].parts[0].text;
      prompts.push(prompt);
      if (prompt.startsWith("You are lengthening")) return answer({ additions: [{ item: 1, paragraphs: paragraphs(1000) }, { item: 2, paragraphs: paragraphs(1000) }] });
      const headings = /Write ONLY these sections now, in order: ([^\n]*?)(?:\. The sections|\n)/.exec(prompt)![1].split("; ");
      const each = Number(/about (\d+) words for EACH section/.exec(prompt)![1]);
      return answer({ sections: headings.map((heading) => ({ heading, level: 1, paragraphs: paragraphs(Math.round(each * share)) })), key_points: ["k"] });
    }));
  }

  it("writes a 5,000-word chapter in three parts, each continuing the last", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const prompts: string[] = [];
    fakeModel(1, prompts);
    const p: any = project();
    await writeBookStep(p);
    expect([p.cursor, p.part]).toEqual([0, 1]);
    await writeBookStep(p);
    await writeBookStep(p);
    expect([p.cursor, p.part]).toEqual([1, 0]);
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain("Already written of this chapter");
    expect(prompts[1]).toContain("Write ONLY these sections now, in order: S3; S4; S5");
    expect(p.draft.chapters[0].sections.map((s: any) => s.heading)).toEqual(["S1", "S2", "S3", "S4", "S5", "S6", "S7"]);
    expect(sectionWords(p.draft.chapters[0].sections)).toBeGreaterThanOrEqual(4900);
    expect(p.draft.chapters[0].key_points).toEqual(["k"]);
    expect(p.warnings).toEqual([]);
  });

  it("lengthens a chapter that came out short, then moves on", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const prompts: string[] = [];
    fakeModel(0.4, prompts);
    const p: any = project();
    for (let i = 0; i < 4; i += 1) await writeBookStep(p);
    expect(prompts[3]).toMatch(/^You are lengthening Chapter 1/);
    expect(p.cursor).toBe(0); // still short: one more lengthening call
    await writeBookStep(p);
    expect(p.cursor).toBe(1);
    expect(sectionWords(p.draft.chapters[0].sections)).toBeGreaterThan(5000 * 0.4 + 3000);
  });

  it("writes a novel scene by scene with recaps", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const prompts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: any, init: any) => {
      const prompt: string = JSON.parse(init.body).contents[0].parts[0].text;
      prompts.push(prompt);
      const count = Number(/"scenes": (\d+) item/.exec(prompt)![1]);
      return answer({ scenes: Array.from({ length: count }, () => paragraphs(1000)), recap: "Mira found the egg." });
    }));
    const p: any = {
      mode: "book", sources: [], references: [], warnings: [], cursor: 0, part: 0, topups: 0, stage: "write",
      options: { topic: "A dragon egg", book_type: "dragon", chapters: 3, total_words: 9000, narration: "first_person" },
      plan: { title: "Ash", summary: "s", setting: "desert", characters: [{ name: "Mira", role: "heroine", description: "d" }], chapters: [1, 2, 3].map((n) => ({ title: `C${n}`, summary: "s", sections: ["a", "b", "c"] })) },
      draft: { title: "Ash", chapters: [] as any[] },
    };
    await writeBookStep(p);
    await writeBookStep(p);
    expect(p.cursor).toBe(1);
    expect(prompts[0]).toContain("First-person narration");
    expect(prompts[1]).toContain("This chapter so far ends with");
    expect(p.draft.chapters[0].sections.every((s: any) => s.heading === "")).toBe(true);
    expect(p.draft.chapters[0].recap).toBe("Mira found the egg.");
    await writeBookStep(p);
    expect(prompts[2]).toContain("Mira found the egg.");
    expect(prompts[2]).toContain("How Chapter 1 ended");
  });
});

describe("story outlines", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads planned scenes in any shape", () => {
    expect(outlineUnits({ sections: ["Mira digs", "The egg hatches"] })).toEqual(["Mira digs", "The egg hatches"]);
    expect(outlineUnits({ scenes: [{ description: "Mira digs" }, { scene: "The egg hatches" }] })).toEqual(["Mira digs", "The egg hatches"]);
    expect(outlineUnits({ sections: "1. Mira digs 2. The egg hatches 3. Hunters arrive" })).toEqual(["Mira digs", "The egg hatches", "Hunters arrive"]);
    expect(outlineUnits({ sections: 4 })).toEqual([]);
  });

  it("drops a label the model put before a chapter title, since the layout prints its own", () => {
    expect(bareTitle("Chapter One: The Locked Hearth")).toBe("The Locked Hearth");
    expect(bareTitle("Act I: The Analog Echo")).toBe("The Analog Echo");
    expect(bareTitle("Part Twenty-Two - Rain")).toBe("Rain");
    expect(bareTitle("Chapter 3. Smoke")).toBe("Smoke");
    expect(bareTitle("Story 4 — The Well")).toBe("The Well");
    expect(bareTitle("Chapter and Verse")).toBe("Chapter and Verse");
    expect(bareTitle("Part One")).toBe("Part One");
    expect(bareTitle("Act of Mercy: A Beginning")).toBe("Act of Mercy: A Beginning");
    expect(bareTitle("Part Civil: War")).toBe("Part Civil: War");
    expect(bareTitle("Book XIV: Ashes")).toBe("Ashes");
    const { blocks } = buildBlocks({ mode: "book", references: [], figures: [], options: { book_type: "screenplay", layout: { toc: false, title_page: false, copyright_page: false } },
      draft: { title: "Echo", chapters: [{ number: 1, title: "Act I: The Analog Echo", sections: [{ heading: "INT. BOOTH - NIGHT", paragraphs: ["Rain."] }] }] } });
    expect(blocks.find((b: any) => b.type === "chapter-title")).toMatchObject({ label: "Part 1", text: "The Analog Echo" });
  });

  it("asks again when the outline gives a chapter no scenes", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const prompts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: any, init: any) => {
      prompts.push(JSON.parse(init.body).contents[0].parts[0].text);
      const sections = prompts.length === 1 ? 4 : ["a", "b", "c", "d"];
      return answer({ title: "Ash", summary: "s", setting: "desert", characters: [{ name: "Mira", role: "heroine", intro: "A cartographer." }],
        chapters: [1, 2, 3].map((n) => ({ title: `C${n}`, summary: "s", sections })) });
    }));
    const plan = await outlineStory({ sources: [], options: { topic: "A dragon egg", book_type: "dragon", chapters: 3, total_words: 12_000 } });
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain('"sections": a list of exactly 4 strings');
    expect(prompts[1]).toContain("Your previous attempt was rejected");
    expect(plan.chapters.map((c: any) => c.sections.length)).toEqual([4, 4, 4]);
  });
});

describe("scripts, poems and comics", () => {
  it("turns script lines, poems and comic pages into paragraphs the layout understands", () => {
    const script = scriptParagraphs([
      { type: "action", text: "Rain on the window." },
      { type: "dialogue", character: "Mira", parenthetical: "quietly", text: "It's here." },
      { type: "transition", text: "cut to" },
    ]);
    expect(script).toEqual(["Rain on the window.", "MIRA\n(quietly)\nIt's here.", "CUT TO:"]);
    expect(formatParagraph("script", script[1]).map((p) => p.variant)).toEqual(["character", "paren", "dialogue"]);
    expect(formatParagraph("script", script[2])[0].variant).toBe("transition");
    expect(formatParagraph("script", script[0])[0].variant).toBe("action");

    const poem = poemSection({ title: "Monsoon", stanzas: [["first line", "second line"], ["third"]] });
    expect(poem.paragraphs).toEqual(["first line\nsecond line", "third"]);
    expect(formatParagraph("poetry", poem.paragraphs[0])[0]).toEqual({ variant: "verse", text: "first line\nsecond line" });

    const page = comicSection({ panels: [{ description: "Mira on a dune.", caption: "Dawn.", dialogue: [{ speaker: "Mira", text: "Look!" }], sfx: "WHOOSH" }], art: "Mira and the dragon at dawn" }, 3);
    expect(page.heading).toBe("Page 3");
    expect(page.paragraphs).toEqual(["Panel 1: Mira on a dune.", "CAPTION: Dawn.", "MIRA: Look!", "SFX: WHOOSH"]);
    expect(formatParagraph("comic", page.paragraphs[2])[0]).toEqual({ variant: "speech", lead: "MIRA:", text: "Look!" });
    expect(formatParagraph("story", "* * *")[0].variant).toBe("break");
  });

  it("lays out a novel with a characters page, prologue and scene breaks", () => {
    const { blocks } = buildBlocks({
      mode: "book", references: [], figures: [],
      options: { book_type: "fantasy", layout: { toc: false, title_page: false, copyright_page: false } },
      draft: { title: "Ash", prologue: "Long ago.\n\nFire fell.", characters: [{ name: "Mira", intro: "A rider." }],
        chapters: [{ number: 1, title: "The Egg", sections: [{ heading: "", paragraphs: ["One."] }, { heading: "", paragraphs: ["Two."] }] }] },
    });
    const texts = blocks.map((b: any) => `${b.type}:${b.variant || ""}:${b.term || b.text || ""}`);
    expect(texts).toContain("chapter-title::Characters");
    expect(texts).toContain("glossary::Mira");
    expect(texts).toContain("chapter-title::Prologue");
    expect(texts.filter((t: string) => t === "p:break:* * *")).toHaveLength(1);
    expect(texts.some((t: string) => t.startsWith("h1:") || t.startsWith("h2:"))).toBe(false);
    expect(blocks.find((b: any) => b.type === "chapter-title" && b.text === "The Egg").label).toBe("Chapter 1");
  });
});

describe("matching sources to chapters", () => {
  it("finds the chapters a source fits and ranks sources for a passage", () => {
    const dragons = "Dragon riders train the young dragon to fly over the desert dunes; the dragon egg hatches in fire and the riders bond with it.";
    const trade = "Spice merchants trade saffron, pepper and cloves along the caravan routes; merchants weigh spice in the bazaar.";
    const chapters = [dragons.repeat(3), trade.repeat(3)];
    expect(chaptersFor(dragons, chapters.map((c) => termCounts(c))).map((c) => c.chapter)).toEqual([1]);
    expect(chaptersFor(trade, chapters).map((c) => c.chapter)).toEqual([2]);
    const ranked = rankSources([{ label: "Trade", text: trade }, { label: "Dragons", text: dragons }], "the dragon egg and its riders");
    expect(ranked[0].label).toBe("Dragons");
  });
});
