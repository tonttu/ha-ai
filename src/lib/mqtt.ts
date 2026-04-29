// MQTT client wrapper for ha-ai
// Handles connection, publishing, and Home Assistant MQTT Discovery

import mqtt from "mqtt";
import type { MqttConfig, MqttDiscoveryPayload } from "./types";

export class HaMqttClient {
  private client: mqtt.MqttClient | null = null;
  private config: MqttConfig;

  constructor(config: MqttConfig) {
    this.config = config;
  }

  /** Connect to the MQTT broker */
  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = `mqtt://${this.config.host}:${this.config.port}`;

      this.client = mqtt.connect(url, {
        username: this.config.username,
        password: this.config.password,
        clientId: `ha-ai-${Date.now()}`,
        clean: true,
        connectTimeout: 10_000,
      });

      this.client.on("connect", () => {
        resolve();
      });

      this.client.on("error", (err) => {
        console.error("MQTT connection error", { error: String(err) });
        reject(err);
      });
    });
  }

  /** Publish MQTT Discovery config for a sensor */
  async publishDiscovery(
    discoveryPrefix: string,
    sensorId: string,
    payload: MqttDiscoveryPayload,
  ): Promise<void> {
    const topic = `${discoveryPrefix}/sensor/${sensorId}/config`;
    await this.publish(topic, JSON.stringify(payload), { retain: true });
  }

  /** Publish a state value (short string, max 255 chars) */
  async publishState(topic: string, state: string): Promise<void> {
    await this.publish(topic, state, { retain: true });
  }

  /** Publish attributes as JSON (for long content like markdown) */
  async publishAttributes(
    topic: string,
    attributes: Record<string, unknown>,
  ): Promise<void> {
    const payload = JSON.stringify(attributes);
    await this.publish(topic, payload, { retain: true });
  }

  /** Disconnect from the broker */
  async disconnect(): Promise<void> {
    if (!this.client) return;
    const client = this.client;

    return new Promise((resolve) => client.end(false, () => resolve()));
  }

  /** Internal publish helper */
  private async publish(
    topic: string,
    payload: string,
    options: mqtt.IClientPublishOptions,
  ): Promise<void> {
    if (!this.client) {
      throw new Error("MQTT client not connected");
    }

    const client = this.client;
    return new Promise((resolve, reject) => {
      client.publish(topic, payload, options, (err) => {
        if (err) {
          console.error("MQTT publish failed", { topic, error: String(err) });
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }
}
