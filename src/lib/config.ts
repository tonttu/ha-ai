// Configuration loader for ha-ai
// Loads YAML config file + environment variables

import { parse as parseYaml } from "yaml";
import { loadWilmaConfig } from "../integrations/wilma/config";
import type { AppConfig, LlmConfig, MqttConfig } from "./types";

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

  const llm: LlmConfig = {
    model: wilmaConfig.llm?.model || "gemini-2.5-flash",
    apiKey: requireEnv("GEMINI_API_KEY"),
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
