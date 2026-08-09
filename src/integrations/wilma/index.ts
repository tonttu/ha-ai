// Wilma integration entry point
// Orchestrates: fetch -> deadline calculation -> LLM -> save -> publish

import { loadConfig } from "../../lib/config";
import { createLlmClient } from "../../lib/llm";
import { formatLlmRunCost, summarizeLlmRunCost } from "../../lib/llm-pricing";
import { LlmUsageMeter } from "../../lib/llm-usage";
import { HaMqttClient } from "../../lib/mqtt";

import type { AppConfig, LlmClient } from "../../lib/types";
import { calculateDeadlines, getRelevantHomeworkForDisplay } from "./deadlines";
import { fetchStudentData } from "./fetcher";
import { preprocessMessages } from "./message-preprocessor";
import { parseLlmResponse } from "./parser";
import { buildSystemPrompt, buildUserContent, hashPromptData } from "./prompt";
import { publishStudentData } from "./publisher";
import { readHash, readMarkdown, writeHash, writeMarkdown } from "./state";
import type { StudentConfig } from "./types";

const DRY_RUN = process.argv.includes("--dry-run");
const FINAL_REASONING_EFFORT = "medium" as const;
const FINAL_MAX_OUTPUT_TOKENS = 8_000;

async function main(): Promise<void> {
  console.log("Starting Wilma integration");
  const startTime = Date.now();

  // Load configuration
  const appConfig = await loadConfig();
  const wilmaConfig = appConfig.integrations.wilma;

  // Initialize clients
  const usageMeter = new LlmUsageMeter();
  const llm = createLlmClient(appConfig.llm, usageMeter);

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
        await processStudent(student, llm, mqtt, wilmaConfig, now);
      } catch (err) {
        console.error("Failed to process student", {
          student: student.id,
          error: String(err),
        });
        // Continue with next student
      }
    }
  } finally {
    try {
      if (mqtt) {
        await mqtt.disconnect();
      }
    } finally {
      const usageSummary = summarizeLlmRunCost(usageMeter.snapshot(), {
        provider: llm.provider,
        model: llm.model,
        override: appConfig.llm.pricing,
      });
      console.log(formatLlmRunCost(usageSummary));
      for (const warning of usageSummary.warnings) {
        console.warn(warning);
      }
    }
  }

  const elapsed = Date.now() - startTime;
  console.log(`Wilma integration complete (${(elapsed / 1000).toFixed(1)}s)`);
}

/** Process a single student: fetch -> process -> publish */
async function processStudent(
  student: StudentConfig,
  llm: LlmClient,
  mqtt: HaMqttClient | null,
  wilmaConfig: AppConfig["integrations"]["wilma"],
  now: Date,
): Promise<void> {
  console.log(`Processing student ${student.name} (${student.id})`);
  // Fetch data from Wilma CLI
  const wilmaData = await fetchStudentData(student.id);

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

  // Summarize only new/changed messages; reuse cached summaries for the rest.
  const preprocessedMessages = await preprocessMessages(
    student.id,
    wilmaData.messages,
    llm,
  );
  console.log("Message preprocessing complete", {
    student: student.id,
    ...preprocessedMessages.stats,
  });

  // Build prompts and call LLM
  const systemPrompt = buildSystemPrompt();
  const userContent = buildUserContent(
    student.name,
    wilmaData,
    homeworkForDisplay,
    preprocessedMessages.messages,
    currentCalendar,
    now,
  );

  // Check if data has changed (skip LLM if unchanged) - skip this in dry-run
  const dataHash = hashPromptData(systemPrompt, userContent, {
    provider: llm.provider,
    model: llm.model,
    reasoningEffort: FINAL_REASONING_EFFORT,
    maxOutputTokens: FINAL_MAX_OUTPUT_TOKENS,
  });
  const previousHash = await readHash(student.id);

  if (
    !DRY_RUN &&
    wilmaConfig.behavior.skip_if_unchanged &&
    dataHash === previousHash
  ) {
    console.log(
      `Data unchanged, skipping LLM processing. Student: ${student.name}, hash: ${dataHash.substring(0, 8)}`,
    );

    // Still publish existing data (in case MQTT retained messages were lost)
    const existingHomework = await readMarkdown(`${student.id}_homework.md`);

    if (mqtt && (currentCalendar || existingHomework)) {
      await publishStudentData(
        mqtt,
        wilmaConfig,
        student.id,
        student.name,
        currentCalendar,
        existingHomework,
      );
    }
    return;
  }

  const llmResponse = await llm.generateWithSystem(systemPrompt, userContent, {
    reasoningEffort: FINAL_REASONING_EFFORT,
    maxOutputTokens: FINAL_MAX_OUTPUT_TOKENS,
  });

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
