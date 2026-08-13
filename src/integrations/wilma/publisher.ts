import type { HaMqttClient } from "../../lib/mqtt";
import type { MqttDiscoveryDevice } from "../../lib/types";
import type { WilmaConfig } from "./types";

const DEVICE_INFO: MqttDiscoveryDevice = {
  identifiers: ["ha_ai"],
  name: "HA AI",
  manufacturer: "ha-ai",
  model: "LLM Integrations",
};

const ORIGIN_INFO = {
  name: "ha-ai",
  sw_version: "0.1.0",
  support_url: "https://github.com/tonttu/ha-ai",
};

export async function publishStudentData(
  mqtt: HaMqttClient,
  config: WilmaConfig,
  studentId: string,
  studentName: string,
  calendar: string,
  homework: string,
  updatedAt: string,
): Promise<void> {
  const prefix = config.mqtt.topic_prefix;
  const discoveryPrefix = config.mqtt.discovery_prefix;

  const calendarSensorId = `wilma_${studentId}_calendar`;
  await mqtt.publishDiscovery(discoveryPrefix, calendarSensorId, {
    name: `Wilma ${studentName} Calendar`,
    unique_id: calendarSensorId,
    default_entity_id: `sensor.ha_ai_${calendarSensorId}`,
    state_topic: `${prefix}/${studentId}/calendar/state`,
    json_attributes_topic: `${prefix}/${studentId}/calendar/attributes`,
    device: DEVICE_INFO,
    origin: ORIGIN_INFO,
    icon: "mdi:calendar-month",
  });
  await mqtt.publishState(`${prefix}/${studentId}/calendar/state`, updatedAt);
  await mqtt.publishAttributes(`${prefix}/${studentId}/calendar/attributes`, {
    content: calendar,
    last_updated: updatedAt,
    student: studentName,
  });

  const homeworkSensorId = `wilma_${studentId}_homework`;
  await mqtt.publishDiscovery(discoveryPrefix, homeworkSensorId, {
    name: `Wilma ${studentName} Homework`,
    unique_id: homeworkSensorId,
    default_entity_id: `sensor.ha_ai_${homeworkSensorId}`,
    state_topic: `${prefix}/${studentId}/homework/state`,
    json_attributes_topic: `${prefix}/${studentId}/homework/attributes`,
    device: DEVICE_INFO,
    origin: ORIGIN_INFO,
    icon: "mdi:book-open-variant",
  });
  await mqtt.publishState(`${prefix}/${studentId}/homework/state`, updatedAt);
  await mqtt.publishAttributes(`${prefix}/${studentId}/homework/attributes`, {
    content: homework,
    last_updated: updatedAt,
    student: studentName,
  });
}

export async function removeStudentData(
  mqtt: HaMqttClient,
  config: WilmaConfig,
  studentId: string,
): Promise<void> {
  const prefix = config.mqtt.topic_prefix;
  const discoveryPrefix = config.mqtt.discovery_prefix;
  for (const kind of ["calendar", "homework"] as const) {
    await mqtt.clearRetained(
      `${discoveryPrefix}/sensor/wilma_${studentId}_${kind}/config`,
    );
    await mqtt.clearRetained(`${prefix}/${studentId}/${kind}/state`);
    await mqtt.clearRetained(`${prefix}/${studentId}/${kind}/attributes`);
  }
}
