import { parse as parseYaml } from "yaml";
import { resolve } from "node:path";
import { z } from "zod";
import { loadWilmaConfig } from "../integrations/wilma/config";
import type {
  AppConfig,
  LlmConfig,
  LlmPricing,
  LlmProvider,
  MqttConfig,
} from "./types";

const PROJECT_ROOT = resolve(import.meta.dir, "../..");
const DEFAULT_CONFIG_PATHS = [
  resolve(PROJECT_ROOT, "config/config.yaml"),
  resolve(PROJECT_ROOT, "config/config.yml"),
];

const AppYamlConfigSchema = z
  .object({
    integrations: z
      .object({
        wilma: z.unknown(),
      })
      .strict(),
  })
  .strict();

const MqttConfigSchema = z.object({
  host: z.string().trim().min(1),
  port: z.coerce.number().int().min(1).max(65_535),
  username: z.string(),
  password: z.string(),
});

export async function loadConfig(): Promise<AppConfig> {
  const yamlConfig = await loadYamlConfig();

  const integrations = yamlConfig?.integrations as
    | { wilma?: unknown }
    | undefined;

  const mqtt = loadMqttConfig(process.env);

  const wilmaConfig = loadWilmaConfig(integrations?.wilma);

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

export function loadMqttConfig(
  env: Record<string, string | undefined>,
): MqttConfig {
  const parsed = MqttConfigSchema.safeParse({
    host: env.MQTT_HOST ?? "localhost",
    port: env.MQTT_PORT ?? "1883",
    username: env.MQTT_USERNAME ?? "",
    password: env.MQTT_PASSWORD ?? "",
  });
  if (!parsed.success) {
    throw new Error(`Invalid MQTT configuration: ${parsed.error.message}`);
  }
  return parsed.data;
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

export function resolveLlmSelection(
  input: LlmSelectionInput,
  warn: (message: string) => void = console.warn,
): Pick<LlmConfig, "provider" | "model"> {
  let provider = input.provider;

  // Older configs specified only a Gemini model, so keep accepting that form.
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

export function apiKeyEnvName(provider: LlmProvider): string {
  return provider === "openai" ? "OPENAI_API_KEY" : "GEMINI_API_KEY";
}

export async function loadYamlConfig(
  configPaths: string[] = process.env.CONFIG_PATH
    ? [process.env.CONFIG_PATH]
    : DEFAULT_CONFIG_PATHS,
): Promise<Record<string, unknown> | null> {
  for (const configPath of configPaths) {
    const file = Bun.file(configPath);
    if (await file.exists()) {
      try {
        const content = await file.text();
        const raw = parseYaml(content) as unknown;
        return AppYamlConfigSchema.parse(raw);
      } catch (err) {
        throw new Error(`Invalid YAML configuration at ${configPath}`, {
          cause: err,
        });
      }
    }
  }
  return null;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Required environment variable ${name} is not set`);
  }
  return value;
}

export function optionalEnv(name: string, defaultValue: string): string {
  return process.env[name] || defaultValue;
}
