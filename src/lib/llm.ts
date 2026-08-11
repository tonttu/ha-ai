// Provider-neutral LLM wrappers for ha-ai

import { GoogleGenAI, type ThinkingConfig, ThinkingLevel } from "@google/genai";
import OpenAI from "openai";
import {
  type LlmUsageMeter,
  normalizeGeminiUsage,
  normalizeOpenAiUsage,
} from "./llm-usage";
import type {
  LlmClient,
  LlmConfig,
  LlmGenerationOptions,
  LlmReasoningEffort,
} from "./types";

interface GeminiTextResponse {
  readonly text?: string;
  readonly modelVersion?: string;
  readonly usageMetadata?: Parameters<typeof normalizeGeminiUsage>[1];
  readonly promptFeedback?: {
    readonly blockReason?: string;
    readonly blockReasonMessage?: string;
  };
  readonly candidates?: Array<{
    readonly finishReason?: string;
    readonly finishMessage?: string;
  }>;
}

export class GeminiClient implements LlmClient {
  private ai: GoogleGenAI;
  readonly provider = "gemini" as const;
  readonly model: string;

  constructor(
    config: LlmConfig,
    private readonly usageMeter?: LlmUsageMeter,
  ) {
    this.ai = new GoogleGenAI({ apiKey: config.apiKey });
    this.model = config.model;
  }

  /**
   * Generate content from a prompt.
   * Returns the text response.
   */
  async generate(
    prompt: string,
    options?: LlmGenerationOptions,
  ): Promise<string> {
    return this.createContent(undefined, prompt, options);
  }

  /**
   * Generate content with separate system instruction and user content.
   */
  async generateWithSystem(
    systemInstruction: string,
    userContent: string,
    options?: LlmGenerationOptions,
  ): Promise<string> {
    return this.createContent(systemInstruction, userContent, options);
  }

  private async createContent(
    systemInstruction: string | undefined,
    contents: string,
    options?: LlmGenerationOptions,
  ): Promise<string> {
    let responseReceived = false;
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        config: {
          systemInstruction,
          maxOutputTokens: options?.maxOutputTokens,
          thinkingConfig: toGeminiThinkingConfig(
            this.model,
            options?.reasoningEffort,
          ),
        },
        contents,
      });
      responseReceived = true;
      this.recordUsage(response.modelVersion, response.usageMetadata);
      return validateGeminiTextResponse(response);
    } catch (err) {
      if (!responseReceived) {
        this.usageMeter?.recordFailure({
          provider: this.provider,
          requestedModel: this.model,
        });
      }
      console.error("LLM generation failed", {
        provider: this.provider,
        model: this.model,
        error: String(err),
      });
      throw err;
    }
  }

  private recordUsage(
    actualModel: string | undefined,
    usage: Parameters<typeof normalizeGeminiUsage>[1] | undefined,
  ): void {
    const identity = {
      provider: this.provider,
      requestedModel: this.model,
      actualModel,
    };
    if (usage) {
      this.usageMeter?.record(normalizeGeminiUsage(identity, usage));
    } else {
      this.usageMeter?.recordUnmetered(identity);
    }
  }
}

export class OpenAiClient implements LlmClient {
  private ai: OpenAI;
  readonly provider = "openai" as const;
  readonly model: string;

  constructor(
    config: LlmConfig,
    private readonly usageMeter?: LlmUsageMeter,
  ) {
    this.ai = new OpenAI({ apiKey: config.apiKey });
    this.model = config.model;
  }

  async generate(
    prompt: string,
    options?: LlmGenerationOptions,
  ): Promise<string> {
    return this.createResponse(undefined, prompt, options);
  }

  async generateWithSystem(
    systemInstruction: string,
    userContent: string,
    options?: LlmGenerationOptions,
  ): Promise<string> {
    return this.createResponse(systemInstruction, userContent, options);
  }

  private async createResponse(
    instructions: string | undefined,
    input: string,
    options?: LlmGenerationOptions,
  ): Promise<string> {
    let responseReceived = false;
    try {
      const response = await this.ai.responses.create({
        model: this.model,
        instructions,
        input,
        store: false,
        reasoning: options?.reasoningEffort
          ? { effort: options.reasoningEffort }
          : undefined,
        max_output_tokens: options?.maxOutputTokens,
      });
      responseReceived = true;

      const identity = {
        provider: this.provider,
        requestedModel: this.model,
        actualModel: response.model,
      };
      if (response.usage) {
        this.usageMeter?.record(normalizeOpenAiUsage(identity, response.usage));
      } else {
        this.usageMeter?.recordUnmetered(identity);
      }
      return validateOpenAiTextResponse(response);
    } catch (err) {
      if (!responseReceived) {
        this.usageMeter?.recordFailure({
          provider: this.provider,
          requestedModel: this.model,
        });
      }
      console.error("LLM generation failed", {
        provider: this.provider,
        model: this.model,
        error: String(err),
      });
      throw err;
    }
  }
}

/** Map the provider-neutral effort to settings actually sent to Gemini. */
export function toGeminiThinkingConfig(
  model: string,
  effort: LlmReasoningEffort | undefined,
): ThinkingConfig | undefined {
  if (!effort) return undefined;

  if (model.startsWith("gemini-2.5-")) {
    const budgets: Record<LlmReasoningEffort, number> = {
      none: 0,
      low: 1_024,
      medium: 4_096,
      high: 8_192,
      xhigh: 16_384,
      max: 24_576,
    };
    return { thinkingBudget: budgets[effort] };
  }

  if (effort === "none") return { thinkingBudget: 0 };
  const levels = {
    low: ThinkingLevel.LOW,
    medium: ThinkingLevel.MEDIUM,
    high: ThinkingLevel.HIGH,
    xhigh: ThinkingLevel.HIGH,
    max: ThinkingLevel.HIGH,
  } as const;
  return { thinkingLevel: levels[effort] };
}

/** Reject blocked, truncated, or empty Gemini responses. */
export function validateGeminiTextResponse(
  response: GeminiTextResponse,
): string {
  if (response.promptFeedback?.blockReason) {
    throw new Error(
      `Gemini blocked the prompt (${response.promptFeedback.blockReason}): ${response.promptFeedback.blockReasonMessage ?? "no details"}`,
    );
  }
  const candidate = response.candidates?.[0];
  if (!candidate) {
    throw new Error("Gemini returned no response candidate");
  }
  if (candidate.finishReason !== "STOP") {
    throw new Error(
      `Gemini response did not complete (${candidate.finishReason ?? "unknown"}): ${candidate.finishMessage ?? "no details"}`,
    );
  }
  const text = response.text?.trim();
  if (!text) throw new Error("Gemini returned an empty text response");
  return text;
}

/** Reject non-completed, errored, or empty OpenAI Responses API results. */
export function validateOpenAiTextResponse(response: {
  status?: string;
  error?: { code?: string; message?: string } | null;
  incomplete_details?: { reason?: string } | null;
  output_text?: string;
}): string {
  if (response.error) {
    throw new Error(
      `OpenAI response failed (${response.error.code ?? "unknown"}): ${response.error.message ?? "no details"}`,
    );
  }
  if (response.status !== "completed") {
    throw new Error(
      `OpenAI response did not complete (${response.status ?? "unknown"}): ${response.incomplete_details?.reason ?? "no details"}`,
    );
  }
  const text = response.output_text?.trim();
  if (!text) throw new Error("OpenAI returned an empty text response");
  return text;
}

/** Construct the configured provider client. */
export function createLlmClient(
  config: LlmConfig,
  usageMeter?: LlmUsageMeter,
): LlmClient {
  return config.provider === "openai"
    ? new OpenAiClient(config, usageMeter)
    : new GeminiClient(config, usageMeter);
}
