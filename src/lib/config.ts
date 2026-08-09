// Configuration loader for ha-ai
// Loads YAML config file + environment variables

import { parse as parseYaml } from "yaml";
import { loadWilmaConfig } from "../integrations/wilma/config";
import type {
  AppConfig,
  LlmConfig,
  LlmPricing,
  LlmProvider,
  MqttConfig,
} from "./types";

const CONFIG_PATHS = ["./config/config.yaml", "./config/config.yml"];

/** Load and merge YAML config with environment variables */
export async function loadConfig(): Promise<AppConfig> {
  // Load YAML config
  const yamlConfig = await loadYamlConfig();

  const integrations = (yamlConfig?.integrations ?? {}) as Record<
    string,
    unknown
  >;

  // Environment variables (MQTT optional for --dry-run)
  const mqtt: MqttConfig = {
    host: process.env.MQTT_HOST || "localhost",
    port: parseInt(process.env.MQTT_PORT || "1883", 10),
    username: process.env.MQTT_USERNAME || "",
    password: process.env.MQTT_PASSWORD || "",
  };

  const wilmaConfig = loadWilmaConfig(integrations.wilma);

  const llmSelection = resolveLlmSelection(wilmaConfig.llm);
  const llm: LlmConfig = {
    ...llmSelection,
    apiKey: requireEnv(apiKeyEnvName(llmSelection.provider)),
    pricing: normalizeLlmPricing(wilmaConfig.llm.pricing),
  };

  const config: AppConfig = {
    mqtt,
    llm,
    integrations: {
      wilma: wilmaConfig,
    },
  };

  return config;
}

interface LlmSelectionInput {
  provider?: LlmProvider;
  model?: string;
}

interface LlmPricingInput {
  input_per_million_usd: number;
  output_per_million_usd: number;
  cached_input_per_million_usd?: number;
  cache_write_input_per_million_usd?: number;
  long_context?: {
    threshold_tokens: number;
    input_multiplier: number;
    output_multiplier: number;
  };
}

/** Normalize the YAML price override into the provider-neutral representation. */
export function normalizeLlmPricing(
  input: LlmPricingInput | undefined,
): LlmPricing | undefined {
  if (!input) return undefined;

  return {
    inputPerMillionUsd: input.input_per_million_usd,
    cachedInputPerMillionUsd:
      input.cached_input_per_million_usd ?? input.input_per_million_usd,
    cacheWriteInputPerMillionUsd:
      input.cache_write_input_per_million_usd ?? input.input_per_million_usd,
    outputPerMillionUsd: input.output_per_million_usd,
    longContext: input.long_context
      ? {
          thresholdTokens: input.long_context.threshold_tokens,
          inputMultiplier: input.long_context.input_multiplier,
          outputMultiplier: input.long_context.output_multiplier,
        }
      : undefined,
  };
}

/** Resolve provider/model defaults while preserving model-only Gemini configs. */
export function resolveLlmSelection(
  input: LlmSelectionInput,
  warn: (message: string) => void = console.warn,
): Pick<LlmConfig, "provider" | "model"> {
  let provider = input.provider;

  if (!provider && input.model) {
    provider = input.model.startsWith("gemini-") ? "gemini" : "openai";
    warn(
      `LLM provider is not configured; inferred ${provider} from model ${input.model}. Add integrations.wilma.llm.provider to config.yaml.`,
    );
  }

  provider ??= "openai";

  return {
    provider,
    model:
      input.model ||
      (provider === "openai" ? "gpt-5.6-luna" : "gemini-2.5-flash"),
  };
}

/** Return the API-key environment variable required by a provider. */
export function apiKeyEnvName(provider: LlmProvider): string {
  return provider === "openai" ? "OPENAI_API_KEY" : "GEMINI_API_KEY";
}

/** Load YAML config file if it exists */
async function loadYamlConfig(): Promise<Record<string, unknown> | null> {
  for (const configPath of CONFIG_PATHS) {
    const file = Bun.file(configPath);
    if (await file.exists()) {
      try {
        const content = await file.text();
        const parsed = parseYaml(content) as Record<string, unknown>;
        return parsed;
      } catch (err) {
        console.warn("Failed to parse YAML config", {
          path: configPath,
          error: String(err),
        });
      }
    }
  }
  return null;
}

/** Get required environment variable or throw */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Required environment variable ${name} is not set`);
  }
  return value;
}

/** Get optional environment variable with default */
export function optionalEnv(name: string, defaultValue: string): string {
  return process.env[name] || defaultValue;
}
