import { describe, expect, test } from "bun:test";
import {
  apiKeyEnvName,
  normalizeLlmPricing,
  resolveLlmSelection,
} from "./config";

describe("LLM configuration", () => {
  test("defaults to OpenAI Luna", () => {
    expect(resolveLlmSelection({}, () => {})).toEqual({
      provider: "openai",
      model: "gpt-5.6-luna",
    });
  });

  test("infers Gemini for a legacy Gemini model", () => {
    const warnings: string[] = [];

    expect(
      resolveLlmSelection({ model: "gemini-2.5-flash" }, (warning) =>
        warnings.push(warning),
      ),
    ).toEqual({
      provider: "gemini",
      model: "gemini-2.5-flash",
    });
    expect(warnings).toHaveLength(1);
  });

  test("uses provider-specific model and credential defaults", () => {
    expect(resolveLlmSelection({ provider: "gemini" }, () => {})).toEqual({
      provider: "gemini",
      model: "gemini-2.5-flash",
    });
    expect(apiKeyEnvName("openai")).toBe("OPENAI_API_KEY");
    expect(apiKeyEnvName("gemini")).toBe("GEMINI_API_KEY");
  });

  test("normalizes active-model pricing and defaults special input rates", () => {
    expect(
      normalizeLlmPricing({
        input_per_million_usd: 1,
        output_per_million_usd: 5,
        long_context: {
          threshold_tokens: 200_000,
          input_multiplier: 2,
          output_multiplier: 1.5,
        },
      }),
    ).toEqual({
      inputPerMillionUsd: 1,
      cachedInputPerMillionUsd: 1,
      cacheWriteInputPerMillionUsd: 1,
      outputPerMillionUsd: 5,
      longContext: {
        thresholdTokens: 200_000,
        inputMultiplier: 2,
        outputMultiplier: 1.5,
      },
    });
  });
});
