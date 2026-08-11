// TypeScript types for Wilma integration

import { z } from "zod";

const NonEmptyStringSchema = z.string().trim().min(1).max(500);
const StudentIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(
    /^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$/,
    "Student id must contain only lowercase letters, digits, underscores, or hyphens",
  );

const MqttTopicPrefixSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (value) =>
      !value.startsWith("/") &&
      !value.endsWith("/") &&
      !value.includes("//") &&
      !/[+#]/.test(value) &&
      [...value].every((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint >= 32 && codePoint !== 127;
      }),
    "MQTT topic prefix must not contain wildcards, control characters, or empty segments",
  );

/** Optional school details used to filter shared messages and news. */
export const StudentSchoolContextSchema = z
  .object({
    grade: NonEmptyStringSchema.optional(),
    groups: z.array(NonEmptyStringSchema).default([]),
    notes: NonEmptyStringSchema.optional(),
  })
  .strict()
  .refine(
    (context) =>
      Boolean(context.grade || context.groups.length > 0 || context.notes),
    { message: "School context must define a grade, group, or notes" },
  );
export type StudentSchoolContext = z.infer<typeof StudentSchoolContextSchema>;

/** Student configuration from config.yaml */
export const StudentConfigSchema = z
  .object({
    id: StudentIdSchema,
    name: NonEmptyStringSchema,
    /** Wilma student number or name; defaults to id for backwards compatibility. */
    wilma_student: NonEmptyStringSchema.optional(),
    school_context: StudentSchoolContextSchema.optional(),
  })
  .strict();
export type StudentConfig = z.infer<typeof StudentConfigSchema>;

const NonnegativeFiniteNumberSchema = z.number().finite().nonnegative();
const PositiveFiniteNumberSchema = z.number().finite().positive();

const LlmPricingConfigSchema = z
  .object({
    input_per_million_usd: NonnegativeFiniteNumberSchema,
    output_per_million_usd: NonnegativeFiniteNumberSchema,
    cached_input_per_million_usd: NonnegativeFiniteNumberSchema.optional(),
    cache_write_input_per_million_usd: NonnegativeFiniteNumberSchema.optional(),
    long_context: z
      .object({
        threshold_tokens: z.number().int().positive(),
        input_multiplier: PositiveFiniteNumberSchema,
        output_multiplier: PositiveFiniteNumberSchema,
      })
      .strict()
      .optional(),
  })
  .strict();

/** Wilma integration configuration */
export const WilmaConfigSchema = z
  .object({
    students: z
      .array(StudentConfigSchema)
      .min(1, "At least one student must be defined")
      .superRefine((students, ctx) => {
        const seen = new Set<string>();
        for (const [index, student] of students.entries()) {
          if (seen.has(student.id)) {
            ctx.addIssue({
              code: "custom",
              message: `Duplicate student id: ${student.id}`,
              path: [index, "id"],
            });
          }
          seen.add(student.id);
        }
      }),
    llm: z
      .object({
        provider: z.enum(["openai", "gemini"]).optional(),
        model: NonEmptyStringSchema.optional(),
        pricing: LlmPricingConfigSchema.optional(),
      })
      .strict()
      .default({}),
    mqtt: z
      .object({
        topic_prefix: MqttTopicPrefixSchema.default("ha-ai/wilma"),
        discovery_prefix: MqttTopicPrefixSchema.default("homeassistant"),
      })
      .strict()
      .default({
        topic_prefix: "ha-ai/wilma",
        discovery_prefix: "homeassistant",
      }),
    behavior: z
      .object({
        skip_if_unchanged: z.boolean().default(true),
        debug_output: z.boolean().default(false),
        cache_retention_days: z.number().int().min(1).max(3650).default(120),
      })
      .strict()
      .default({
        skip_if_unchanged: true,
        debug_output: false,
        cache_retention_days: 120,
      }),
  })
  .strict();
export type WilmaConfig = z.infer<typeof WilmaConfigSchema>;

// -- Wilma CLI output types --
// These are based on the wilma-cli --json output format.
// The exact structure may need adjustment based on actual CLI output.

export interface WilmaScheduleEntry {
  /** YYYY-MM-DD */
  date: string;
  /** 1=Monday ... 5=Friday */
  dayOfWeek: number;
  start: string;
  end: string;
  subject: string;
  subjectCode: string;
  teacher: string;
  teacherCode: string;
  groupId: number;
}

export interface WilmaExamEntry {
  examId: number;
  /** YYYY-MM-DD */
  date: string;
  name: string;
  subject: string;
  subjectCode: string;
  topic: string | null;
  teacher: string;
  teacherCode: string;
}

export interface WilmaHomeworkEntry {
  /** YYYY-MM-DD */
  date: string;
  subject: string;
  subjectCode: string;
  homework: string;
  teacher: string;
  teacherCode: string;
}

/** Message as returned by `wilma messages read|list` */
export interface WilmaMessageEntry {
  wilmaId: number;
  subject: string;
  sentAt: string;
  folder: string;
  senderId?: number | null;
  senderType?: number | null;
  senderName?: string | null;
  sendersJson?: Record<string, unknown> | null;
  status?: number | null;
  content?: string | null;
  fetchedAt: string;
}

/** Trimmed message for LLM context (only relevant fields) */
export interface WilmaMessageForLlm {
  wilmaId: number;
  subject: string;
  sentAt: string;
  senderName?: string | null;
  content?: string | null;
}

/** Message content prepared for the final calendar-generation prompt. */
export interface PreparedWilmaMessage {
  subject: string;
  sentAt: string;
  senderName?: string | null;
  summary: string;
  preprocessed: boolean;
}

export interface WilmaNewsEntry {
  wilmaId: number;
  title: string;
  subtitle?: string | null;
  author?: string | null;
  published?: string | null;
  content?: string | null;
  fetchedAt: string;
}

/** All data fetched from Wilma for one student */
export interface WilmaStudentData {
  schedule: WilmaScheduleEntry[];
  exams: WilmaExamEntry[];
  homework: WilmaHomeworkEntry[];
  messages: WilmaMessageForLlm[];
  news: WilmaNewsEntry[];
}

// -- Processed types --

export interface HomeworkWithDeadline {
  subject: string;
  description: string;
  deadline: string | null; // Calculated from schedule, null if unknown
  deadlineWeekday?: string; // 'ma', 'ti', etc.
  isToday: boolean;
  isTomorrow: boolean;
  isOverdue: boolean;
}

export interface ProcessedStudentOutput {
  calendar: string; // Markdown content
  homework: string; // Markdown content
}
