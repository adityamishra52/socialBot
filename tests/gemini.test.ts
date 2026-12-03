import { afterEach, describe, expect, it, vi } from "vitest";
import { BUSY_MEMORY_MS, generate, priceUsage, rateFor, rateLimited, textModels, LITE_MODELS } from "../src/server/gemini";
import { ApiError, RateLimitError } from "../src/server/errors";
import { retryInfo } from "../src/server/http";

const reply = (status: number, body: any) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("Gemini fallbacks", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("moves to the next free lite model when one is busy", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const called: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: any) => {
      called.push(String(url).split("/models/")[1].split(":")[0]);
      if (called.length === 1) return reply(503, { error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } });
      if (called.length === 2) return reply(429, { error: { code: 429, message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" } });
      return reply(200, { candidates: [{ content: { parts: [{ text: "{}" }] } }], modelVersion: "gemini-flash-lite-latest" });
    }));
    const data = await generate({ contents: [] });
    expect(data.candidates).toHaveLength(1);
    expect(called).toEqual(LITE_MODELS.slice(0, 3));
    expect(textModels().every((m) => /lite/.test(m))).toBe(true);
  });

  it("goes back to the cheaper main model a few minutes after a busy spell", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      let mainBusy = true;
      const called: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: any) => {
        const model = String(url).split("/models/")[1].split(":")[0];
        called.push(model);
        if (model === LITE_MODELS[0] && mainBusy) return reply(503, { error: { code: 503, message: "high demand", status: "UNAVAILABLE" } });
        if (model === LITE_MODELS[1]) return reply(503, { error: { code: 503, message: "high demand", status: "UNAVAILABLE" } });
        return reply(200, { candidates: [{ content: { parts: [{ text: "{}" }] } }], modelVersion: model });
      }));
      await generate({ contents: [] });
      expect(called.at(-1)).toBe(LITE_MODELS[2]);
      called.length = 0;
      await generate({ contents: [] }); // still busy on Google's side: straight to the fallback
      expect(called).toEqual([LITE_MODELS[2]]);
      mainBusy = false;
      vi.setSystemTime(Date.now() + BUSY_MEMORY_MS + 1000);
      called.length = 0;
      await generate({ contents: [] });
      expect(called).toEqual([LITE_MODELS[0]]);
      expect(textModels()[0]).toBe(LITE_MODELS[0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says plainly when every lite model is busy", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    vi.stubGlobal("fetch", vi.fn(async () => reply(503, { error: { code: 503, message: "high demand" } })));
    await expect(generate({ contents: [] })).rejects.toThrow("All the free Gemini lite models are busy");
  });

  it("says how long to wait when every model is over its free per-minute limit", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      n += 1;
      if (n === 4) return reply(404, { error: { code: 404, message: "models/x is not found", status: "NOT_FOUND" } });
      return reply(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: `You exceeded your current quota. Please retry in ${10 * n}.4s.`,
        details: [
          { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests", quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] },
          { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: `${10 * n}s` },
        ] } });
    }));
    const failure = await generate({ contents: [] }).catch((e) => e);
    expect(failure).toBeInstanceOf(RateLimitError);
    expect(failure.perDay).toBe(false);
    expect(failure.retryAfter).toBe(LITE_MODELS.length >= 5 ? 50 : 30); // the longest wait any model gave
    expect(failure.hint).toContain("carries on");
  });

  it("still says to wait when the last model tried is a retired one", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      n += 1;
      if (n === 1) return reply(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded. Please retry in 21s." } });
      if (n === LITE_MODELS.length) return reply(404, { error: { code: 404, message: "models/x is not found", status: "NOT_FOUND" } });
      return reply(503, { error: { code: 503, message: "high demand", status: "UNAVAILABLE" } });
    }));
    const failure = await generate({ contents: [] }).catch((e) => e);
    expect(failure).toBeInstanceOf(RateLimitError);
    expect(failure.retryAfter).toBe(21);
  });

  it("prices a lite-image picture at the image rate, not the text rate", () => {
    delete process.env.GEMINI_BILLING_TIER;
    const usage = priceUsage({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1120 }, modelVersion: "gemini-3.1-flash-lite-image" }, "gemini-3.1-flash-lite-image", "image");
    expect(usage.cost_usd).toBeCloseTo(0.0336 + 0.000025, 6);
    expect(rateFor("gemini-3.1-flash-lite")![0]).toBe("gemini-3.1-flash-lite");
  });

  it("knows a daily limit won't renew in a minute", () => {
    const daily = rateLimited([Object.assign(new ApiError("x"), { retryAfter: 20, perDay: true })]);
    expect(daily.perDay).toBe(true);
    expect(daily.message).toContain("Today's free Gemini limit");
    expect(retryInfo(null, "Please retry in 7.2s.", null)).toEqual({ retryAfter: 8, perDay: false });
    expect(retryInfo(null, "Too many requests", "30")).toEqual({ retryAfter: 30, perDay: false });
  });
});
