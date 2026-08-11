import { describe, expect, test } from "bun:test";
import type { HaMqttClient } from "../../lib/mqtt";
import { loadWilmaConfig } from "./config";
import { publishStudentData, removeStudentData } from "./publisher";

class FakeMqtt {
  discoveries: Array<{
    prefix: string;
    id: string;
    payload: Record<string, unknown>;
  }> = [];
  states: Array<{ topic: string; value: string }> = [];
  attributes: Array<{ topic: string; value: Record<string, unknown> }> = [];
  cleared: string[] = [];

  async publishDiscovery(
    prefix: string,
    id: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    this.discoveries.push({ prefix, id, payload });
  }

  async publishState(topic: string, value: string): Promise<void> {
    this.states.push({ topic, value });
  }

  async publishAttributes(
    topic: string,
    value: Record<string, unknown>,
  ): Promise<void> {
    this.attributes.push({ topic, value });
  }

  async clearRetained(topic: string): Promise<void> {
    this.cleared.push(topic);
  }
}

const config = loadWilmaConfig({
  students: [{ id: "child1", name: "Child One" }],
});

describe("Wilma MQTT publishing", () => {
  test("publishes stable default entity IDs and a stable update timestamp", async () => {
    const fake = new FakeMqtt();
    const updatedAt = "2026-08-10T09:00:00.000Z";
    await publishStudentData(
      fake as unknown as HaMqttClient,
      config,
      "child1",
      "Child One",
      "calendar",
      "homework",
      updatedAt,
    );

    expect(
      fake.discoveries.map((item) => item.payload.default_entity_id),
    ).toEqual([
      "sensor.ha_ai_wilma_child1_calendar",
      "sensor.ha_ai_wilma_child1_homework",
    ]);
    expect(fake.states.every((item) => item.value === updatedAt)).toBe(true);
    expect(
      fake.attributes.every((item) => item.value.last_updated === updatedAt),
    ).toBe(true);
  });

  test("clears discovery, state, and attributes for removed students", async () => {
    const fake = new FakeMqtt();
    await removeStudentData(fake as unknown as HaMqttClient, config, "removed");

    expect(fake.cleared).toHaveLength(6);
    expect(fake.cleared).toContain(
      "homeassistant/sensor/wilma_removed_calendar/config",
    );
    expect(fake.cleared).toContain("ha-ai/wilma/removed/homework/attributes");
  });
});
