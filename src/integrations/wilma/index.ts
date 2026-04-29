// Wilma integration entry point
// Orchestrates: fetch -> deadline calculation -> LLM -> save -> publish

import { loadConfig } from "../../lib/config";
import { GeminiClient } from "../../lib/llm";
import { HaMqttClient } from "../../lib/mqtt";

import type { AppConfig } from "../../lib/types";
import { calculateDeadlines, getRelevantHomeworkForDisplay } from "./deadlines";
import { fetchStudentData, hashStudentData } from "./fetcher";
import { parseLlmResponse } from "./parser";
import { buildSystemPrompt, buildUserContent } from "./prompt";
import { publishStudentData } from "./publisher";
import { readHash, readMarkdown, writeHash, writeMarkdown } from "./state";
import type { StudentConfig } from "./types";

const DRY_RUN = process.argv.includes("--dry-run");

async function main(): Promise<void> {
  console.log("Starting Wilma integration", { dryRun: DRY_RUN });
  const startTime = Date.now();

  // Load configuration
  const appConfig = await loadConfig();
  const wilmaConfig = appConfig.integrations.wilma;

  // Initialize clients
  const llmModel = wilmaConfig.llm.model || appConfig.llm.model;
  const gemini = new GeminiClient({ ...appConfig.llm, model: llmModel });

  let mqtt: HaMqttClient | null = null;

  try {
    if (!DRY_RUN) {
      mqtt = new HaMqttClient(appConfig.mqtt);
      await mqtt.connect();
    }

    // Process each student
    const now = new Date();
    for (const student of wilmaConfig.students) {
      try {
        await processStudent(student, gemini, mqtt, wilmaConfig, now);
      } catch (err) {
        console.error("Failed to process student", {
          student: student.id,
          error: String(err),
        });
        // Continue with next student
      }
    }
  } finally {
    if (mqtt) {
      await mqtt.disconnect();
    }
  }

  const elapsed = Date.now() - startTime;
  console.log(`Wilma integration complete (${(elapsed / 1000).toFixed(1)}s)`);
}

/** Process a single student: fetch -> process -> publish */
async function processStudent(
  student: StudentConfig,
  gemini: GeminiClient,
  mqtt: HaMqttClient | null,
  wilmaConfig: AppConfig["integrations"]["wilma"],
  now: Date,
): Promise<void> {
  console.log("Processing student", { student: student.id });
  // Fetch data from Wilma CLI
  const wilmaData = await fetchStudentData(student.id);

  // Check if data has changed (skip LLM if unchanged) - skip this in dry-run
  const dataHash = hashStudentData(wilmaData);
  const previousHash = await readHash(student.id);

  if (
    !DRY_RUN &&
    wilmaConfig.behavior.skip_if_unchanged &&
    dataHash === previousHash
  ) {
    console.log("Data unchanged, skipping LLM processing", {
      student: student.id,
      hash: dataHash.substring(0, 8),
    });

    // Still publish existing data (in case MQTT retained messages were lost)
    const existingCalendar = await readMarkdown(`${student.id}_calendar.md`);
    const existingHomework = await readMarkdown(`${student.id}_homework.md`);

    if (mqtt && (existingCalendar || existingHomework)) {
      await publishStudentData(
        mqtt,
        wilmaConfig,
        student.id,
        student.name,
        existingCalendar,
        existingHomework,
      );
    }
    return;
  }

  // Calculate homework deadlines (in code, not LLM)
  const homeworkWithDeadlines = calculateDeadlines(
    wilmaData.homework,
    wilmaData.schedule,
    now,
  );
  const homeworkForDisplay = getRelevantHomeworkForDisplay(
    homeworkWithDeadlines,
  );

  // Read current calendar markdown
  const currentCalendar = await readMarkdown(`${student.id}_calendar.md`);

  // Build prompts and call LLM
  const systemPrompt = buildSystemPrompt();
  const userContent = buildUserContent(
    student.name,
    wilmaData,
    homeworkForDisplay,
    currentCalendar,
    now,
  );

  const llmResponse = await gemini.generateWithSystem(
    systemPrompt,
    userContent,
  );

  // Parse LLM response
  const { calendar, homework } = parseLlmResponse(llmResponse);

  // Save to disk
  await writeMarkdown(`${student.id}_calendar.md`, calendar);
  await writeMarkdown(`${student.id}_homework.md`, homework);
  await writeHash(student.id, dataHash);

  // Save LLM debug output
  const debugContent = [
    "# SYSTEM PROMPT",
    systemPrompt,
    "",
    "# USER CONTENT",
    userContent,
    "",
    "# LLM RESPONSE",
    llmResponse,
  ].join("\n\n");
  await writeMarkdown(`${student.id}_llm_debug.md`, debugContent);

  // Publish to MQTT (skip in dry-run)
  if (mqtt) {
    await publishStudentData(
      mqtt,
      wilmaConfig,
      student.id,
      student.name,
      calendar,
      homework,
    );
  }

  if (DRY_RUN) {
    console.log(`\n${"=".repeat(60)}`);
    console.log(`${student.name} - HOMEWORK`);
    console.log("=".repeat(60));
    console.log(homework);
    console.log(`\n${"=".repeat(60)}`);
    console.log(`${student.name} - CALENDAR`);
    console.log("=".repeat(60));
    console.log(calendar);
    console.log(`${"=".repeat(60)}\n`);
  }
}

main().catch((err) => {
  console.error("Wilma integration failed", { error: String(err) });
  process.exit(1);
});
