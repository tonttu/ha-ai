import type { LlmProvider } from "./types";

export interface LlmCallIdentity {
  provider: LlmProvider;
  requestedModel: string;
  actualModel?: string;
}

export interface LlmUsageRecord extends LlmCallIdentity {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export interface LlmUsageSnapshot {
  records: LlmUsageRecord[];
  failedCalls: LlmCallIdentity[];
  unmeteredCalls: LlmCallIdentity[];
}

/** Collect usage from every LLM call made during one integration run. */
export class LlmUsageMeter {
  private readonly records: LlmUsageRecord[] = [];
  private readonly failedCalls: LlmCallIdentity[] = [];
  private readonly unmeteredCalls: LlmCallIdentity[] = [];

  record(usage: LlmUsageRecord): void {
    this.records.push(usage);
  }

  recordFailure(identity: LlmCallIdentity): void {
    this.failedCalls.push(identity);
  }

  recordUnmetered(identity: LlmCallIdentity): void {
    this.unmeteredCalls.push(identity);
  }

  snapshot(): LlmUsageSnapshot {
    return {
      records: this.records.map((record) => ({ ...record })),
      failedCalls: this.failedCalls.map((call) => ({ ...call })),
      unmeteredCalls: this.unmeteredCalls.map((call) => ({ ...call })),
    };
  }
}

export interface OpenAiUsageLike {
  input_tokens?: number;
  input_tokens_details?: {
    cached_tokens?: number;
    cache_write_tokens?: number;
  };
  output_tokens?: number;
  output_tokens_details?: {
    reasoning_tokens?: number;
  };
  total_tokens?: number;
}

export interface GeminiUsageLike {
  promptTokenCount?: number;
  cachedContentTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  toolUsePromptTokenCount?: number;
  totalTokenCount?: number;
}

/** Convert Responses API usage into the shared, billed-token representation. */
export function normalizeOpenAiUsage(
  identity: LlmCallIdentity,
  usage: OpenAiUsageLike,
): LlmUsageRecord {
  const inputTokens = tokenCount(usage.input_tokens);
  const outputTokens = tokenCount(usage.output_tokens);

  return {
    ...identity,
    inputTokens,
    cachedInputTokens: tokenCount(usage.input_tokens_details?.cached_tokens),
    cacheWriteInputTokens: tokenCount(
      usage.input_tokens_details?.cache_write_tokens,
    ),
    outputTokens,
    reasoningTokens: tokenCount(usage.output_tokens_details?.reasoning_tokens),
    totalTokens:
      usage.total_tokens === undefined
        ? inputTokens + outputTokens
        : tokenCount(usage.total_tokens),
  };
}

/** Convert Gemini usage, including separately billed thinking tokens. */
export function normalizeGeminiUsage(
  identity: LlmCallIdentity,
  usage: GeminiUsageLike,
): LlmUsageRecord {
  const promptTokens = tokenCount(usage.promptTokenCount);
  const toolUsePromptTokens = tokenCount(usage.toolUsePromptTokenCount);
  const candidateTokens = tokenCount(usage.candidatesTokenCount);
  const reasoningTokens = tokenCount(usage.thoughtsTokenCount);
  const inputTokens = promptTokens + toolUsePromptTokens;
  const outputTokens = candidateTokens + reasoningTokens;

  return {
    ...identity,
    inputTokens,
    cachedInputTokens: tokenCount(usage.cachedContentTokenCount),
    cacheWriteInputTokens: 0,
    outputTokens,
    reasoningTokens,
    totalTokens:
      usage.totalTokenCount === undefined
        ? inputTokens + outputTokens
        : tokenCount(usage.totalTokenCount),
  };
}

function tokenCount(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}
