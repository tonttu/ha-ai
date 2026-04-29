// MQTT publisher for Wilma integration
// Handles MQTT Discovery and data publishing for student sensors

import type { HaMqttClient } from "../../lib/mqtt";
import type { MqttDiscoveryDevice } from "../../lib/types";
import type { WilmaConfig } from "./types";

/** Shared device info for all Wilma sensors */
const DEVICE_INFO: MqttDiscoveryDevice = {
  identifiers: ["ha_ai"],
  name: "HA AI",
  manufacturer: "ha-ai",
  model: "LLM Integrations",
};

/** Publish all Wilma data for a student to MQTT */
export async function publishStudentData(
  mqtt: HaMqttClient,
  config: WilmaConfig,
  studentId: string,
  studentName: string,
  calendar: string,
  homework: string,
): Promise<void> {
  const prefix = config.mqtt.topic_prefix;
  const discoveryPrefix = config.mqtt.discovery_prefix;
  const now = new Date().toISOString();

  // -- Calendar sensor --
  const calendarSensorId = `wilma_${studentId}_calendar`;
  await mqtt.publishDiscovery(discoveryPrefix, calendarSensorId, {
    name: `Wilma ${studentName} Calendar`,
    unique_id: calendarSensorId,
    state_topic: `${prefix}/${studentId}/calendar/state`,
    json_attributes_topic: `${prefix}/${studentId}/calendar/attributes`,
    device: DEVICE_INFO,
    icon: "mdi:calendar-month",
  });
  await mqtt.publishState(`${prefix}/${studentId}/calendar/state`, now);
  await mqtt.publishAttributes(`${prefix}/${studentId}/calendar/attributes`, {
    content: calendar,
    last_updated: now,
    student: studentName,
  });

  // -- Homework sensor --
  const homeworkSensorId = `wilma_${studentId}_homework`;
  await mqtt.publishDiscovery(discoveryPrefix, homeworkSensorId, {
    name: `Wilma ${studentName} Homework`,
    unique_id: homeworkSensorId,
    state_topic: `${prefix}/${studentId}/homework/state`,
    json_attributes_topic: `${prefix}/${studentId}/homework/attributes`,
    device: DEVICE_INFO,
    icon: "mdi:book-open-variant",
  });
  await mqtt.publishState(`${prefix}/${studentId}/homework/state`, now);
  await mqtt.publishAttributes(`${prefix}/${studentId}/homework/attributes`, {
    content: homework,
    last_updated: now,
    student: studentName,
  });
}
