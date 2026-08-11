import { describe, expect, test } from "bun:test";
import { ThinkingLevel } from "@google/genai";
import {
  toGeminiThinkingConfig,
  validateGeminiTextResponse,
  validateOpenAiTextResponse,
} from "./llm";

describe("LLM response contracts", () => {
  test("rejects incomplete, failed, and empty OpenAI responses", () => {
    expect(
      validateOpenAiTextResponse({
        status: "completed",
        error: null,
        output_text: "  complete  ",
      }),
    ).toBe("complete");
    expect(() =>
      validateOpenAiTextResponse({
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
        output_text: "partial",
      }),
    ).toThrow("did not complete");
    expect(() =>
      validateOpenAiTextResponse({
        status: "failed",
        error: { code: "server_error", message: "failed" },
      }),
    ).toThrow("response failed");
    expect(() =>
      validateOpenAiTextResponse({ status: "completed", output_text: " " }),
    ).toThrow("empty");
  });

  test("rejects blocked, truncated, and empty Gemini responses", () => {
    expect(
      validateGeminiTextResponse({
        text: "  complete  ",
        candidates: [{ finishReason: "STOP" }],
      }),
    ).toBe("complete");
    expect(() =>
      validateGeminiTextResponse({
        promptFeedback: { blockReason: "SAFETY" },
      }),
    ).toThrow("blocked");
    expect(() =>
      validateGeminiTextResponse({
        text: "partial",
        candidates: [{ finishReason: "MAX_TOKENS" }],
      }),
    ).toThrow("did not complete");
    expect(() =>
      validateGeminiTextResponse({
        text: " ",
        candidates: [{ finishReason: "STOP" }],
      }),
    ).toThrow("empty");
  });

  test("maps reasoning effort to Gemini request settings", () => {
    expect(toGeminiThinkingConfig("gemini-2.5-flash", "none")).toEqual({
      thinkingBudget: 0,
    });
    expect(toGeminiThinkingConfig("gemini-2.5-flash", "medium")).toEqual({
      thinkingBudget: 4096,
    });
    expect(toGeminiThinkingConfig("gemini-3-flash", "high")).toEqual({
      thinkingLevel: ThinkingLevel.HIGH,
    });
  });
});
