import { describe, expect, test } from "bun:test";
import {
  formatLlmRunCost,
  MODEL_PRICE_CATALOG,
  summarizeLlmRunCost,
} from "./llm-pricing";
import type { LlmUsageRecord, LlmUsageSnapshot } from "./llm-usage";

const makeRecord = (
  overrides: Partial<LlmUsageRecord> = {},
): LlmUsageRecord => ({
  provider: "openai",
  requestedModel: "gpt-5.6-luna",
  inputTokens: 1_000,
  cachedInputTokens: 300,
  cacheWriteInputTokens: 100,
  outputTokens: 400,
  reasoningTokens: 200,
  totalTokens: 1_400,
  ...overrides,
});

const makeSnapshot = (
  records: LlmUsageRecord[],
  extra: Partial<LlmUsageSnapshot> = {},
): LlmUsageSnapshot => ({
  records,
  failedCalls: [],
  unmeteredCalls: [],
  ...extra,
});

describe("LLM pricing", () => {
  test("catalogs both default models with auditable metadata", () => {
    expect(
      MODEL_PRICE_CATALOG.some(
        (entry) =>
          entry.provider === "openai" && entry.model === "gpt-5.6-luna",
      ),
    ).toBe(true);
    expect(
      MODEL_PRICE_CATALOG.some(
        (entry) =>
          entry.provider === "gemini" && entry.model === "gemini-2.5-flash",
      ),
    ).toBe(true);
    for (const entry of MODEL_PRICE_CATALOG) {
      expect(entry.currency).toBe("USD");
      expect(entry.sourceUrl).toStartWith("https://");
      expect(entry.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  test("prices ordinary, cached, cache-write, and output tokens", () => {
    const summary = summarizeLlmRunCost(makeSnapshot([makeRecord()]), {
      provider: "openai",
      model: "gpt-5.6-luna",
    });

    // (600 * $0.20 + 300 * $0.02 + 100 * $0.25 + 400 * $1.20) / 1M
    expect(summary.costUsd).toBeCloseTo(0.000631, 12);
    expect(summary).toMatchObject({
      totalCalls: 1,
      meteredCalls: 1,
      pricedCalls: 1,
      inputTokens: 1_000,
      outputTokens: 400,
    });
  });

  test("applies long-context multipliers to the whole request", () => {
    const summary = summarizeLlmRunCost(
      makeSnapshot([
        makeRecord({
          inputTokens: 300_000,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
          outputTokens: 100_000,
          reasoningTokens: 0,
          totalTokens: 400_000,
        }),
      ]),
      { provider: "openai", model: "gpt-5.6-luna" },
    );

    expect(summary.costUsd).toBeCloseTo(0.3, 12);
  });

  test("uses the active-model override before the catalog", () => {
    const summary = summarizeLlmRunCost(
      makeSnapshot([
        makeRecord({
          provider: "openai",
          requestedModel: "private-model",
          inputTokens: 1_000_000,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
          outputTokens: 1_000_000,
        }),
      ]),
      {
        provider: "openai",
        model: "private-model",
        override: {
          inputPerMillionUsd: 2,
          cachedInputPerMillionUsd: 2,
          cacheWriteInputPerMillionUsd: 2,
          outputPerMillionUsd: 8,
        },
      },
    );

    expect(summary.costUsd).toBe(10);
    expect(summary.pricingSources[0]?.origin).toBe("override");
  });

  test("falls back from an unknown returned version to the requested model", () => {
    const summary = summarizeLlmRunCost(
      makeSnapshot([makeRecord({ actualModel: "gpt-5.6-luna-2026-08-01" })]),
      { provider: "openai", model: "gpt-5.6-luna" },
    );

    expect(summary.pricedCalls).toBe(1);
    expect(summary.pricingSources[0]?.model).toBe("gpt-5.6-luna");
  });

  test("prefers exact returned-model pricing over the requested alias", () => {
    const summary = summarizeLlmRunCost(
      makeSnapshot([
        makeRecord({
          requestedModel: "deployment-alias",
          actualModel: "gpt-5.6-luna",
        }),
      ]),
      { provider: "openai", model: "deployment-alias" },
    );

    expect(summary.pricedCalls).toBe(1);
    expect(summary.pricingSources[0]?.model).toBe("gpt-5.6-luna");
  });

  test("aggregates preprocessing and final-generation usage", () => {
    const summary = summarizeLlmRunCost(
      makeSnapshot([
        makeRecord(),
        makeRecord({
          inputTokens: 2_000,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
          outputTokens: 500,
          reasoningTokens: 100,
          totalTokens: 2_500,
        }),
      ]),
      { provider: "openai", model: "gpt-5.6-luna" },
    );

    expect(summary).toMatchObject({
      totalCalls: 2,
      inputTokens: 3_000,
      cachedInputTokens: 300,
      cacheWriteInputTokens: 100,
      outputTokens: 900,
      reasoningTokens: 300,
      totalTokens: 3_900,
    });
  });

  test("reports unknown, unmetered, and failed calls without guessing", () => {
    const identity = { provider: "openai" as const, requestedModel: "unknown" };
    const summary = summarizeLlmRunCost(
      makeSnapshot([makeRecord(identity)], {
        unmeteredCalls: [identity],
        failedCalls: [identity],
      }),
      { provider: "openai", model: "unknown" },
    );

    expect(summary).toMatchObject({
      totalCalls: 3,
      unpricedCalls: 1,
      unmeteredCalls: 1,
      failedCalls: 1,
      costUsd: 0,
    });
    expect(formatLlmRunCost(summary)).toContain(
      "estimated list-price cost unavailable",
    );
    expect(formatLlmRunCost(summary)).toContain(
      "excluded calls: 1 unpriced, 1 without usage, 1 failed",
    );
  });

  test("formats one concise aggregate and warns when catalog data is stale", () => {
    const summary = summarizeLlmRunCost(
      makeSnapshot([makeRecord()]),
      { provider: "openai", model: "gpt-5.6-luna" },
      new Date("2026-12-31T00:00:00Z"),
    );

    expect(formatLlmRunCost(summary)).toBe(
      "LLM usage: 1 call | input 1,000 (300 cached, 100 cache-write) | output 400 (200 reasoning) | estimated list-price cost $0.000631 USD | rates for openai/gpt-5.6-luna verified 2026-08-09",
    );
    expect(summary.warnings).toHaveLength(1);
  });

  test("reports a zero-cost run when no LLM calls were made", () => {
    const summary = summarizeLlmRunCost(makeSnapshot([]), {
      provider: "openai",
      model: "gpt-5.6-luna",
    });

    expect(formatLlmRunCost(summary)).toContain(
      "estimated list-price cost $0.000000 USD",
    );
  });
});
