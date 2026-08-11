// Shared types for ha-ai platform

// -- MQTT --

export interface MqttConfig {
  host: string;
  port: number;
  username: string;
  password: string;
}

export interface MqttDiscoveryDevice {
  identifiers: string[];
  name: string;
  manufacturer: string;
  model?: string;
}

export interface MqttDiscoveryOrigin {
  name: string;
  sw_version: string;
  support_url: string;
}

export interface MqttDiscoveryPayload {
  name: string;
  unique_id: string;
  default_entity_id: string;
  state_topic: string;
  json_attributes_topic: string;
  device: MqttDiscoveryDevice;
  origin: MqttDiscoveryOrigin;
  icon?: string;
}

// -- LLM --

export type LlmProvider = "openai" | "gemini";

export type LlmReasoningEffort =
  | "none"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export interface LlmConfig {
  provider: LlmProvider;
  model: string;
  apiKey: string;
  pricing?: LlmPricing;
}

export interface LlmLongContextPricing {
  thresholdTokens: number;
  inputMultiplier: number;
  outputMultiplier: number;
}

export interface LlmPricing {
  inputPerMillionUsd: number;
  cachedInputPerMillionUsd: number;
  cacheWriteInputPerMillionUsd: number;
  outputPerMillionUsd: number;
  longContext?: LlmLongContextPricing;
}

export interface LlmGenerationOptions {
  reasoningEffort?: LlmReasoningEffort;
  maxOutputTokens?: number;
}

export interface LlmClient {
  readonly provider: LlmProvider;
  readonly model: string;
  generate(prompt: string, options?: LlmGenerationOptions): Promise<string>;
  generateWithSystem(
    systemInstruction: string,
    userContent: string,
    options?: LlmGenerationOptions,
  ): Promise<string>;
}

export interface LlmGenerationIdentity {
  provider: LlmProvider;
  model: string;
  reasoningEffort?: LlmReasoningEffort;
  maxOutputTokens?: number;
}

// -- Config --

import type { WilmaConfig } from "../integrations/wilma/types";

export interface AppConfig {
  mqtt: MqttConfig;
  llm: LlmConfig;
  integrations: {
    wilma: WilmaConfig;
  };
}

// -- Integration interface --

export interface Integration {
  name: string;
  run(): Promise<void>;
}
