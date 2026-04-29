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

export interface MqttDiscoveryPayload {
  name: string;
  unique_id: string;
  state_topic: string;
  json_attributes_topic: string;
  device: MqttDiscoveryDevice;
  icon?: string;
}

// -- LLM --

export interface LlmConfig {
  model: string;
  apiKey: string;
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
