import { describe, expect, test } from "bun:test";
import { loadWilmaConfig } from "./config";

describe("Wilma configuration", () => {
  test("accepts a complete active-model pricing override", () => {
    const config = loadWilmaConfig({
      students: [{ id: "child", name: "Child" }],
      llm: {
        pricing: {
          input_per_million_usd: 0.2,
          cached_input_per_million_usd: 0.02,
          cache_write_input_per_million_usd: 0.25,
          output_per_million_usd: 1.2,
          long_context: {
            threshold_tokens: 272_000,
            input_multiplier: 2,
            output_multiplier: 1.5,
          },
        },
      },
    });

    expect(config.llm.pricing?.long_context?.threshold_tokens).toBe(272_000);
  });

  test("rejects invalid pricing values", () => {
    expect(() =>
      loadWilmaConfig({
        students: [{ id: "child", name: "Child" }],
        llm: {
          pricing: {
            input_per_million_usd: -1,
            output_per_million_usd: Number.POSITIVE_INFINITY,
          },
        },
      }),
    ).toThrow("Invalid Wilma configuration");
  });
});
