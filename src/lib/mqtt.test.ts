import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type mqtt from "mqtt";
import { HaMqttClient } from "./mqtt";

class FakeTransport extends EventEmitter {
  published: Array<{
    topic: string;
    payload: string;
    options: mqtt.IClientPublishOptions;
  }> = [];
  ended = false;

  publish(
    topic: string,
    payload: string,
    options: mqtt.IClientPublishOptions,
    callback: (error?: Error) => void,
  ): void {
    this.published.push({ topic, payload, options });
    callback();
  }

  end(_force: boolean, callback?: () => void): void {
    this.ended = true;
    callback?.();
  }
}

const config = {
  host: "broker",
  port: 1883,
  username: "user",
  password: "password",
};

function factoryFor(
  transport: FakeTransport,
  event: "connect" | "error" = "connect",
): typeof mqtt.connect {
  return ((_url: string, _options: mqtt.IClientOptions) => {
    queueMicrotask(() =>
      event === "connect"
        ? transport.emit("connect")
        : transport.emit("error", new Error("connection failed")),
    );
    return transport;
  }) as unknown as typeof mqtt.connect;
}

describe("MQTT client", () => {
  test("connects, publishes retained QoS 1 payloads, and disconnects", async () => {
    const transport = new FakeTransport();
    const client = new HaMqttClient(config, factoryFor(transport));
    await client.connect();
    await client.publishState("topic/state", "state");
    await client.publishAttributes("topic/attributes", { value: 1 });
    await client.clearRetained("topic/old");
    await client.disconnect();

    expect(transport.published).toHaveLength(3);
    expect(
      transport.published.every(
        (item) => item.options.qos === 1 && item.options.retain === true,
      ),
    ).toBe(true);
    expect(transport.published[2]?.payload).toBe("");
    expect(transport.ended).toBe(true);
  });

  test("rejects an initial connection error", async () => {
    const transport = new FakeTransport();
    const client = new HaMqttClient(config, factoryFor(transport, "error"));

    await expect(client.connect()).rejects.toThrow("connection failed");
    expect(transport.ended).toBe(true);
  });
});
