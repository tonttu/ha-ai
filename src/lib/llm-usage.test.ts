import { describe, expect, test } from "bun:test";
import {
  LlmUsageMeter,
  normalizeGeminiUsage,
  normalizeOpenAiUsage,
} from "./llm-usage";

describe("LLM usage normalization", () => {
  test("normalizes OpenAI cache and reasoning details", () => {
    const usage = normalizeOpenAiUsage(
      {
        provider: "openai",
        requestedModel: "gpt-5.6-luna",
        actualModel: "gpt-5.6-luna-2026-08-01",
      },
      {
        input_tokens: 1_000,
        input_tokens_details: {
          cached_tokens: 300,
          cache_write_tokens: 100,
        },
        output_tokens: 400,
        output_tokens_details: { reasoning_tokens: 200 },
        total_tokens: 1_400,
      },
    );

    expect(usage).toMatchObject({
      inputTokens: 1_000,
      cachedInputTokens: 300,
      cacheWriteInputTokens: 100,
      outputTokens: 400,
      reasoningTokens: 200,
      totalTokens: 1_400,
    });
  });

  test("adds Gemini thinking to billed output exactly once", () => {
    const usage = normalizeGeminiUsage(
      {
        provider: "gemini",
        requestedModel: "gemini-2.5-flash",
      },
      {
        promptTokenCount: 1_000,
        cachedContentTokenCount: 250,
        toolUsePromptTokenCount: 20,
        candidatesTokenCount: 100,
        thoughtsTokenCount: 50,
        totalTokenCount: 1_170,
      },
    );

    expect(usage).toMatchObject({
      inputTokens: 1_020,
      cachedInputTokens: 250,
      cacheWriteInputTokens: 0,
      outputTokens: 150,
      reasoningTokens: 50,
      totalTokens: 1_170,
    });
  });

  test("takes an isolated snapshot of concurrent-safe synchronous records", () => {
    const meter = new LlmUsageMeter();
    meter.record(
      normalizeOpenAiUsage(
        { provider: "openai", requestedModel: "gpt-5.6-luna" },
        { input_tokens: 10, output_tokens: 5 },
      ),
    );
    meter.recordUnmetered({
      provider: "openai",
      requestedModel: "gpt-5.6-luna",
    });
    meter.recordFailure({
      provider: "openai",
      requestedModel: "gpt-5.6-luna",
    });

    const snapshot = meter.snapshot();
    const snapshotRecord = snapshot.records[0];
    if (!snapshotRecord) throw new Error("Expected a metered usage record");
    snapshotRecord.inputTokens = 999;

    expect(meter.snapshot().records[0]?.inputTokens).toBe(10);
    expect(meter.snapshot().unmeteredCalls).toHaveLength(1);
    expect(meter.snapshot().failedCalls).toHaveLength(1);
  });
});
