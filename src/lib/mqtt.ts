// MQTT client wrapper for ha-ai
// Handles connection, publishing, and Home Assistant MQTT Discovery

import mqtt from "mqtt";
import type { MqttConfig, MqttDiscoveryPayload } from "./types";

export class HaMqttClient {
  private client: mqtt.MqttClient | null = null;

  constructor(
    private readonly config: MqttConfig,
    private readonly connectClient: typeof mqtt.connect = mqtt.connect,
  ) {}

  /** Connect to the MQTT broker */
  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = `mqtt://${this.config.host}:${this.config.port}`;

      this.client = this.connectClient(url, {
        username: this.config.username,
        password: this.config.password,
        clientId: `ha-ai-${Date.now()}`,
        clean: true,
        connectTimeout: 10_000,
      });

      const client = this.client;
      const onConnect = () => {
        client.removeListener("error", onInitialError);
        client.on("error", (err) => {
          console.error("MQTT client error", { error: String(err) });
        });
        resolve();
      };
      const onInitialError = (err: Error) => {
        client.removeListener("connect", onConnect);
        client.end(true);
        this.client = null;
        reject(err);
      };

      client.once("connect", onConnect);
      client.once("error", onInitialError);
      client.on("offline", () => {
        console.warn("MQTT client is offline");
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

  /** Clear a retained topic, including obsolete discovery configurations. */
  async clearRetained(topic: string): Promise<void> {
    await this.publish(topic, "", { retain: true });
  }

  /** Disconnect from the broker */
  async disconnect(): Promise<void> {
    if (!this.client) return;
    const client = this.client;

    return new Promise((resolve) =>
      client.end(false, () => {
        this.client = null;
        resolve();
      }),
    );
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
      client.publish(topic, payload, { qos: 1, ...options }, (err) => {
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
