// Gemini LLM wrapper for ha-ai

import { GoogleGenAI } from "@google/genai";
import type { LlmConfig } from "./types";

export class GeminiClient {
  private ai: GoogleGenAI;
  private model: string;

  constructor(config: LlmConfig) {
    this.ai = new GoogleGenAI({ apiKey: config.apiKey });
    this.model = config.model;
  }

  /**
   * Generate content from a prompt.
   * Returns the text response.
   */
  async generate(prompt: string): Promise<string> {
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents: prompt,
      });

      return response.text ?? "";
    } catch (err) {
      console.error("LLM generation failed", {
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
  ): Promise<string> {
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        config: {
          systemInstruction,
        },
        contents: userContent,
      });

      return response.text ?? "";
    } catch (err) {
      console.error("LLM generation failed", {
        model: this.model,
        error: String(err),
      });
      throw err;
    }
  }
}
