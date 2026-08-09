import { describe, expect, test } from "bun:test";
import { apiKeyEnvName, resolveLlmSelection } from "./config";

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
});
