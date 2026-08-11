import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  apiKeyEnvName,
  loadYamlConfig,
  loadMqttConfig,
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

  test("validates the MQTT port instead of partially parsing it", () => {
    expect(loadMqttConfig({ MQTT_PORT: "8883" }).port).toBe(8883);
    expect(() => loadMqttConfig({ MQTT_PORT: "1883oops" })).toThrow(
      "Invalid MQTT configuration",
    );
    expect(() => loadMqttConfig({ MQTT_PORT: "70000" })).toThrow(
      "Invalid MQTT configuration",
    );
    expect(() => loadMqttConfig({ MQTT_HOST: "   " })).toThrow(
      "Invalid MQTT configuration",
    );
  });

  test("fails on a present invalid YAML file instead of hiding the error", async () => {
    const root = await mkdtemp(join(tmpdir(), "ha-ai-config-"));
    const path = join(root, "config.yaml");
    try {
      await writeFile(path, "integrations: [invalid", "utf8");
      await expect(loadYamlConfig([path])).rejects.toThrow(
        "Invalid YAML configuration",
      );

      await writeFile(
        path,
        "integrations:\n  wilma: {}\nunknown_top_level: true\n",
        "utf8",
      );
      await expect(loadYamlConfig([path])).rejects.toThrow(
        "Invalid YAML configuration",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
