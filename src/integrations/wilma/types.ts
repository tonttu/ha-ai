// TypeScript types for Wilma integration

import { z } from "zod";

const NonEmptyStringSchema = z.string().trim().min(1);

/** Optional school details used to filter shared messages and news. */
export const StudentSchoolContextSchema = z
  .object({
    grade: NonEmptyStringSchema.optional(),
    groups: z.array(NonEmptyStringSchema).default([]),
    notes: NonEmptyStringSchema.optional(),
  })
  .refine(
    (context) =>
      Boolean(context.grade || context.groups.length > 0 || context.notes),
    { message: "School context must define a grade, group, or notes" },
  );
export type StudentSchoolContext = z.infer<typeof StudentSchoolContextSchema>;

/** Student configuration from config.yaml */
export const StudentConfigSchema = z.object({
  id: z.string(), // 'child1' | 'child2'
  name: z.string(), // 'Child 1' | 'Child 2'
  school_context: StudentSchoolContextSchema.optional(),
});
export type StudentConfig = z.infer<typeof StudentConfigSchema>;

const NonnegativeFiniteNumberSchema = z.number().finite().nonnegative();
const PositiveFiniteNumberSchema = z.number().finite().positive();

const LlmPricingConfigSchema = z.object({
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
    .optional(),
});

/** Wilma integration configuration */
export const WilmaConfigSchema = z.object({
  students: z
    .array(StudentConfigSchema)
    .min(1, "At least one student must be defined"),
  llm: z
    .object({
      provider: z.enum(["openai", "gemini"]).optional(),
      model: z.string().optional(), // Override global LLM model
      pricing: LlmPricingConfigSchema.optional(),
    })
    .default({}),
  mqtt: z
    .object({
      topic_prefix: z.string().default("ha-ai/wilma"),
      discovery_prefix: z.string().default("homeassistant"),
    })
    .default({
      topic_prefix: "ha-ai/wilma",
      discovery_prefix: "homeassistant",
    }),
  behavior: z
    .object({
      skip_if_unchanged: z.boolean().default(true),
    })
    .default({ skip_if_unchanged: true }),
});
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
