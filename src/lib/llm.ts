// Provider-neutral LLM wrappers for ha-ai

import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import type { LlmClient, LlmConfig, LlmGenerationOptions } from "./types";

export class GeminiClient implements LlmClient {
  private ai: GoogleGenAI;
  readonly provider = "gemini" as const;
  readonly model: string;

  constructor(config: LlmConfig) {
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
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        config: {
          maxOutputTokens: options?.maxOutputTokens,
        },
        contents: prompt,
      });

      return response.text ?? "";
    } catch (err) {
      console.error("LLM generation failed", {
        provider: this.provider,
        model: this.model,
        error: String(err),
      });
      throw err;
    }
  }

  /**
   * Generate content with separate system instruction and user content.
   */
  async generateWithSystem(
    systemInstruction: string,
    userContent: string,
    options?: LlmGenerationOptions,
  ): Promise<string> {
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        config: {
          systemInstruction,
          maxOutputTokens: options?.maxOutputTokens,
        },
        contents: userContent,
      });

      return response.text ?? "";
    } catch (err) {
      console.error("LLM generation failed", {
        provider: this.provider,
        model: this.model,
        error: String(err),
      });
      throw err;
    }
  }
}

export class OpenAiClient implements LlmClient {
  private ai: OpenAI;
  readonly provider = "openai" as const;
  readonly model: string;

  constructor(config: LlmConfig) {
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

      return response.output_text ?? "";
    } catch (err) {
      console.error("LLM generation failed", {
        provider: this.provider,
        model: this.model,
        error: String(err),
      });
      throw err;
    }
  }
}

/** Construct the configured provider client. */
export function createLlmClient(config: LlmConfig): LlmClient {
  return config.provider === "openai"
    ? new OpenAiClient(config)
    : new GeminiClient(config);
}
