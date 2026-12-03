import { afterEach, describe, expect, it, vi } from "vitest";
import { ObjectId } from "mongodb";

// No database in tests: saving a project or an AI cost record does nothing.
vi.mock("../src/server/db", async (original) => {
  const real: any = await original();
  const collection = {
    replaceOne: async () => ({}), updateMany: async () => ({}), updateOne: async () => ({}),
    insertOne: async () => ({ insertedId: new ObjectId() }), find: () => ({ toArray: async () => [] }),
  };
  return { ...real, col: async () => collection };
});

await import("../src/server/app"); // the routes are registered through app (as on the server)
const { revisePart, startRevision } = await import("../src/server/routes-manuscript");
const { revisionGroups } = await import("../src/server/writer");

const reply = (status: number, body: any) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const scene = (n: number, words: number) => ({ heading: "", level: 1, paragraphs: [`Scene ${n} begins. ${"word ".repeat(words - 3).trim()}`] });

function novel() {
  return {
    _id: new ObjectId(), user_id: new ObjectId(), mode: "book", status: "ready", sources: [], references: [],
    options: { book_type: "fantasy", voice: "novelist", topic: "A dragon egg" },
    plan: { summary: "Mira finds a dragon egg.", characters: [{ name: "Mira", role: "heroine" }] },
    draft: { title: "Ash", chapters: [{ number: 1, title: "The Egg", sections: [1, 2, 3, 4, 5].map((n) => scene(n, 700)) }] },
  };
}

/** A model that returns the scenes it was given with "Revised" in front, and a note per part. */
function fakeModel(prompts: string[]) {
  vi.stubGlobal("fetch", vi.fn(async (_url: any, init: any) => {
    const prompt = JSON.parse(init.body).contents[0].parts[0].text;
    prompts.push(prompt);
    const given = JSON.parse(/<text>\n([\s\S]*?)\n<\/text>/.exec(prompt)![1]).sections;
    const sections = given.map((s: any) => ({ ...s, paragraphs: s.paragraphs.map((p: string) => `Revised ${p}`) }));
    const text = JSON.stringify({ sections, note: `Part ${prompts.length}: named the dragon Ember.` });
    return reply(200, { candidates: [{ content: { parts: [{ text }] } }], modelVersion: "gemini-3.1-flash-lite" });
  }));
}

describe("Revise with AI, a part at a time", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("groups a chapter's scenes into parts of about 1,500 words", () => {
    expect(revisionGroups([1, 2, 3, 4, 5].map((n) => scene(n, 700)))).toEqual([[0, 1], [2, 3], [4]]);
    expect(revisionGroups([scene(1, 4000), scene(2, 200)])).toEqual([[0], [1]]);
    expect(revisionGroups([scene(1, 300), scene(2, 300)])).toEqual([[0, 1]]);
  });

  it("revises a 3,500-word chapter in three requests, each continuing the last, then finishes", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const prompts: string[] = [];
    fakeModel(prompts);
    const p: any = novel();
    const original = p.draft;
    startRevision(p, "Name the dragon Ember", 0);
    expect(p.revising.groups).toHaveLength(3);

    await revisePart(p, p.user_id);
    expect(prompts[0]).toContain("part 1 of 3: scenes 1-2 of 5");
    const first = p.draft.chapters[0].sections.map((s: any) => s.paragraphs[0].slice(0, 16));
    expect(first).toEqual(["Revised Scene 1 ", "Revised Scene 2 ", "Scene 3 begins. ", "Scene 4 begins. ", "Scene 5 begins. "]); // whole after each part
    expect(p.revising.next).toBe(1);

    await revisePart(p, p.user_id);
    expect(prompts[1]).toContain("part 2 of 3: scenes 3-4 of 5");
    expect(prompts[1]).toContain("How the revised text before this part ends");
    expect(prompts[1]).toContain("Part 1: named the dragon Ember.");
    expect(prompts[1]).not.toContain("Scene 1 begins"); // only its own scenes, plus the tail

    await revisePart(p, p.user_id);
    expect(p.revising).toBeNull();
    expect(p.draft.chapters[0].sections.every((s: any) => s.paragraphs[0].startsWith("Revised Scene"))).toBe(true);
    expect(p.previous.draft).toBe(original);
    expect(p.revisions.at(-1).note).toContain("Part 3: named the dragon Ember.");

    // A short chapter is still one request.
    const q: any = novel();
    q.draft.chapters[0].sections = [scene(1, 400), scene(2, 400)];
    startRevision(q, "Sharper dialogue", 0);
    await revisePart(q, q.user_id);
    expect(q.revising).toBeNull();
    expect(prompts.at(-1)).not.toContain("a part at a time");
  });

  it("waits while another request holds the part, and frees it when the AI fails", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const prompts: string[] = [];
    fakeModel(prompts);
    const p: any = novel();
    startRevision(p, "Name the dragon Ember", 0);
    p.revising.locked_until = Date.now() + 30_000;
    await revisePart(p, p.user_id);
    expect(prompts).toHaveLength(0);

    p.revising.locked_until = 0;
    vi.stubGlobal("fetch", vi.fn(async () => reply(503, { error: { code: 503, message: "high demand", status: "UNAVAILABLE" } })));
    await expect(revisePart(p, p.user_id)).rejects.toThrow(/busy/);
    expect(p.revising.locked_until).toBe(0);
    expect(p.revising.next).toBe(0);

    // Asking again with the same request carries on with the same revision.
    const job = p.revising;
    startRevision(p, "Name the dragon Ember", 0);
    expect(p.revising).toBe(job);
  });
});
