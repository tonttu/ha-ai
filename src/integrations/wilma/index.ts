import { loadConfig } from "../../lib/config";
import { createLlmClient } from "../../lib/llm";
import { formatLlmRunCost, summarizeLlmRunCost } from "../../lib/llm-pricing";
import { LlmUsageMeter } from "../../lib/llm-usage";
import { HaMqttClient } from "../../lib/mqtt";

import type { AppConfig, LlmClient } from "../../lib/types";
import { calculateDeadlines, getRelevantHomeworkForDisplay } from "./deadlines";
import { fetchStudentData } from "./fetcher";
import { preprocessMessages } from "./message-preprocessor";
import { parseCalendarResponse, renderHomeworkMarkdown } from "./parser";
import { buildSystemPrompt, buildUserContent, hashPromptData } from "./prompt";
import { publishStudentData, removeStudentData } from "./publisher";
import {
  acquireRunLock,
  commitStudentOutput,
  removeDebugOutput,
  readPublishedStudentIds,
  readStudentOutput,
  removeStudentState,
  writePublishedStudentIds,
} from "./state";
import type { StudentConfig } from "./types";

const FINAL_REASONING_EFFORT = "medium" as const;
const FINAL_MAX_OUTPUT_TOKENS = 8_000;

export interface RunOptions {
  dryRun?: boolean;
  now?: Date;
}

export async function main(options: RunOptions = {}): Promise<void> {
  const dryRun = options.dryRun ?? process.argv.includes("--dry-run");
  console.log("Starting Wilma integration", { dryRun });
  const startTime = Date.now();
  const releaseLock = await acquireRunLock();
  const usageMeter = new LlmUsageMeter();
  let appConfig: AppConfig | undefined;
  let llm: LlmClient | undefined;
  let mqtt: HaMqttClient | null = null;

  try {
    appConfig = await loadConfig();
    const wilmaConfig = appConfig.integrations.wilma;
    const activeLlm = createLlmClient(appConfig.llm, usageMeter);
    llm = activeLlm;

    if (!dryRun) {
      mqtt = new HaMqttClient(appConfig.mqtt);
      await mqtt.connect();
      await removeObsoleteStudents(mqtt, wilmaConfig);
    }

    const now = options.now ?? new Date();
    const failures = await processStudents(
      wilmaConfig.students,
      async (student) =>
        processStudent(student, activeLlm, mqtt, wilmaConfig, now, dryRun),
    );
    for (const failure of failures) {
      console.error("Failed to process student", {
        student: failure.student.id,
        error: failure.error.message,
      });
    }

    if (mqtt) {
      await writePublishedStudentIds(
        wilmaConfig.students.map((student) => student.id),
      );
    }
    if (failures.length) {
      throw new AggregateError(
        failures.map((failure) => failure.error),
        `${failures.length} student(s) failed`,
      );
    }

    const elapsed = Date.now() - startTime;
    console.log(`Wilma integration complete (${(elapsed / 1000).toFixed(1)}s)`);
  } finally {
    try {
      if (mqtt) await mqtt.disconnect();
    } finally {
      try {
        if (appConfig && llm) {
          const usageSummary = summarizeLlmRunCost(usageMeter.snapshot(), {
            provider: llm.provider,
            model: llm.model,
            override: appConfig.llm.pricing,
          });
          console.log(formatLlmRunCost(usageSummary));
          for (const warning of usageSummary.warnings) console.warn(warning);
        }
      } finally {
        await releaseLock();
      }
    }
  }
}

export async function processStudents(
  students: StudentConfig[],
  processor: (student: StudentConfig) => Promise<void>,
): Promise<Array<{ student: StudentConfig; error: Error }>> {
  const failures: Array<{ student: StudentConfig; error: Error }> = [];
  for (const student of students) {
    try {
      await processor(student);
    } catch (error) {
      failures.push({
        student,
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  }
  return failures;
}

async function removeObsoleteStudents(
  mqtt: HaMqttClient,
  config: AppConfig["integrations"]["wilma"],
): Promise<void> {
  const configured = new Set(config.students.map((student) => student.id));
  for (const previousId of await readPublishedStudentIds()) {
    if (!configured.has(previousId)) {
      console.log("Removing obsolete Home Assistant discovery entities", {
        student: previousId,
      });
      await removeStudentData(mqtt, config, previousId);
      await removeStudentState(previousId);
    }
  }
}

/** Process one student without committing unless every preceding stage succeeds. */
export async function processStudent(
  student: StudentConfig,
  llm: LlmClient,
  mqtt: HaMqttClient | null,
  wilmaConfig: AppConfig["integrations"]["wilma"],
  now: Date,
  dryRun: boolean,
): Promise<void> {
  console.log(`Processing student ${student.name} (${student.id})`);
  if (!dryRun && !wilmaConfig.behavior.debug_output) {
    await removeDebugOutput(student.id);
  }
  const wilmaData = await fetchStudentData(
    student,
    wilmaConfig.behavior.cache_retention_days,
    dryRun,
  );

  const homeworkWithDeadlines = calculateDeadlines(
    wilmaData.homework,
    wilmaData.schedule,
    now,
  );
  const homework = renderHomeworkMarkdown(
    getRelevantHomeworkForDisplay(homeworkWithDeadlines),
  );
  const previous = dryRun ? null : await readStudentOutput(student.id);

  const preprocessedMessages = await preprocessMessages(
    student,
    wilmaData.messages,
    llm,
    {
      retentionDays: wilmaConfig.behavior.cache_retention_days,
      cacheEnabled: !dryRun,
    },
  );
  console.log("Message preprocessing complete", {
    student: student.id,
    ...preprocessedMessages.stats,
  });

  const systemPrompt = buildSystemPrompt();
  const userContent = buildUserContent(
    student,
    wilmaData,
    preprocessedMessages.messages,
    now,
  );
  const dataHash = hashPromptData(
    systemPrompt,
    userContent,
    {
      provider: llm.provider,
      model: llm.model,
      reasoningEffort: FINAL_REASONING_EFFORT,
      maxOutputTokens: FINAL_MAX_OUTPUT_TOKENS,
    },
    { homework },
  );

  if (
    !dryRun &&
    wilmaConfig.behavior.skip_if_unchanged &&
    dataHash === previous?.hash &&
    previous.calendar &&
    previous.homework
  ) {
    console.log("Data unchanged, skipping final LLM generation", {
      student: student.id,
      hash: dataHash.slice(0, 8),
    });
    if (mqtt) {
      await publishStudentData(
        mqtt,
        wilmaConfig,
        student.id,
        student.name,
        previous.calendar,
        previous.homework,
        previous.updatedAt ?? new Date(0).toISOString(),
      );
    }
    return;
  }

  const llmResponse = await llm.generateWithSystem(systemPrompt, userContent, {
    reasoningEffort: FINAL_REASONING_EFFORT,
    maxOutputTokens: FINAL_MAX_OUTPUT_TOKENS,
  });
  const calendar = parseCalendarResponse(llmResponse);
  const updatedAt = now.toISOString();

  if (!dryRun) {
    const debugContent = wilmaConfig.behavior.debug_output
      ? [
          "# SYSTEM PROMPT",
          systemPrompt,
          "",
          "# USER CONTENT",
          userContent,
          "",
          "# LLM RESPONSE",
          llmResponse,
        ].join("\n\n")
      : undefined;
    await commitStudentOutput(student.id, {
      calendar,
      homework,
      hash: dataHash,
      updatedAt,
      debugContent,
    });

    if (mqtt) {
      await publishStudentData(
        mqtt,
        wilmaConfig,
        student.id,
        student.name,
        calendar,
        homework,
        updatedAt,
      );
    }
  } else {
    printDryRun(student, homework, calendar);
  }
}

function printDryRun(
  student: StudentConfig,
  homework: string,
  calendar: string,
): void {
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

if (import.meta.main) {
  main().catch((error) => {
    console.error("Wilma integration failed", { error: String(error) });
    process.exitCode = 1;
  });
}
