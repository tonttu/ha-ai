import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LlmClient,
  LlmGenerationOptions,
  LlmProvider,
} from "../../lib/types";
import {
  buildMessageSummarySystemPrompt,
  preprocessMessages,
} from "./message-preprocessor";
import type { StudentConfig, WilmaMessageForLlm } from "./types";

class FakeLlmClient implements LlmClient {
  readonly calls: Array<{
    systemInstruction: string;
    userContent: string;
    options?: LlmGenerationOptions;
  }> = [];

  constructor(
    readonly provider: LlmProvider,
    readonly model: string,
    private readonly responses: Array<string | Error>,
  ) {}

  async generate(): Promise<string> {
    throw new Error("Not used by message preprocessing");
  }

  async generateWithSystem(
    systemInstruction: string,
    userContent: string,
    options?: LlmGenerationOptions,
  ): Promise<string> {
    this.calls.push({ systemInstruction, userContent, options });
    const response = this.responses.shift();
    if (response instanceof Error) throw response;
    if (response === undefined) throw new Error("No fake response configured");
    return response;
  }
}

const makeMessage = (
  overrides: Partial<WilmaMessageForLlm> = {},
): WilmaMessageForLlm => ({
  wilmaId: 123,
  subject: "Retkipäivä",
  sentAt: "2026-08-08T09:00:00.000Z",
  senderName: "Opettaja",
  content: "Retki on tiistaina. Ota eväät mukaan.",
  ...overrides,
});

const makeStudent = (
  overrides: Partial<StudentConfig> = {},
): StudentConfig => ({
  id: "student",
  name: "Oppilas",
  ...overrides,
});

let cacheRoot: string;

beforeEach(async () => {
  cacheRoot = await mkdtemp(join(tmpdir(), "ha-ai-message-summary-"));
});

afterEach(async () => {
  await rm(cacheRoot, { recursive: true, force: true });
});

describe("Wilma message preprocessing", () => {
  test("instructs the model to remove ordinary lesson lists but retain exceptions", () => {
    const systemPrompt = buildMessageSummarySystemPrompt();

    expect(systemPrompt).toContain(
      "tavallinen viikoittainen tai päiväkohtainen lukujärjestys",
    );
    expect(systemPrompt).toContain(
      "säilytä aloitus-/lopetusaika ja kokoontumispaikka, poista oppiaineet",
    );
    expect(systemPrompt).toContain(
      'Jos viestissä on vain tavallinen lukujärjestys, vastaa {"relevant":false,"summary":""}',
    );
  });

  test("summarizes once and reuses the cached result", async () => {
    const llm = new FakeLlmClient("openai", "gpt-5.6-luna", [
      JSON.stringify({
        relevant: true,
        summary: "Retki tiistaina; eväät mukaan.",
      }),
    ]);

    const first = await preprocessMessages(
      makeStudent(),
      [makeMessage()],
      llm,
      {
        cacheRoot,
      },
    );
    const second = await preprocessMessages(
      makeStudent(),
      [makeMessage()],
      llm,
      {
        cacheRoot,
      },
    );

    expect(first.messages[0]).toEqual({
      subject: "Retkipäivä",
      sentAt: "2026-08-08T09:00:00.000Z",
      senderName: "Opettaja",
      summary: "Retki tiistaina; eväät mukaan.",
      preprocessed: true,
    });
    expect(first.stats.generated).toBe(1);
    expect(second.stats.cacheHits).toBe(1);
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]?.options?.reasoningEffort).toBe("low");
  });

  test("passes school context to the model and invalidates cache when it changes", async () => {
    const llm = new FakeLlmClient("openai", "gpt-5.6-luna", [
      '{"relevant":true,"summary":"Viides luokka"}',
      '{"relevant":true,"summary":"Kuudes luokka"}',
    ]);

    await preprocessMessages(
      makeStudent({
        school_context: { grade: "5", groups: ["5A"] },
      }),
      [makeMessage()],
      llm,
      { cacheRoot },
    );
    await preprocessMessages(
      makeStudent({
        school_context: { grade: "6", groups: ["6A"] },
      }),
      [makeMessage()],
      llm,
      { cacheRoot },
    );

    expect(llm.calls).toHaveLength(2);
    expect(JSON.parse(llm.calls[0]?.userContent ?? "{}")).toMatchObject({
      student: {
        name: "Oppilas",
        schoolContext: { grade: "5", groups: ["5A"] },
      },
    });
    expect(llm.calls[0]?.systemInstruction).toContain(
      "Jos kohderyhmä puuttuu tai jää epäselväksi",
    );
  });

  test("invalidates when source or generation identity changes", async () => {
    const firstClient = new FakeLlmClient("openai", "gpt-5.6-luna", [
      '{"relevant":true,"summary":"Ensimmäinen"}',
      '{"relevant":true,"summary":"Muuttunut"}',
    ]);

    await preprocessMessages(makeStudent(), [makeMessage()], firstClient, {
      cacheRoot,
    });
    await preprocessMessages(
      makeStudent(),
      [makeMessage({ content: "Retki siirtyi keskiviikolle." })],
      firstClient,
      { cacheRoot },
    );

    const secondClient = new FakeLlmClient("gemini", "gemini-2.5-flash", [
      '{"relevant":true,"summary":"Gemini-yhteenveto"}',
    ]);
    await preprocessMessages(
      makeStudent(),
      [makeMessage({ content: "Retki siirtyi keskiviikolle." })],
      secondClient,
      { cacheRoot },
    );

    expect(firstClient.calls).toHaveLength(2);
    expect(secondClient.calls).toHaveLength(1);
  });

  test("omits irrelevant cached messages", async () => {
    const llm = new FakeLlmClient("openai", "gpt-5.6-luna", [
      '{"relevant":false,"summary":""}',
    ]);

    const first = await preprocessMessages(
      makeStudent(),
      [makeMessage()],
      llm,
      {
        cacheRoot,
      },
    );
    const second = await preprocessMessages(
      makeStudent(),
      [makeMessage()],
      llm,
      {
        cacheRoot,
      },
    );

    expect(first.messages).toEqual([]);
    expect(first.stats).toMatchObject({ generated: 1, irrelevant: 1 });
    expect(second.stats).toMatchObject({ cacheHits: 1, irrelevant: 1 });
    expect(llm.calls).toHaveLength(1);
  });

  test("falls back to raw content and retries after a failure", async () => {
    const failingClient = new FakeLlmClient("openai", "gpt-5.6-luna", [
      new Error("temporary failure"),
    ]);
    const fallback = await preprocessMessages(
      makeStudent(),
      [makeMessage()],
      failingClient,
      { cacheRoot },
    );

    expect(fallback.messages[0]).toMatchObject({
      summary: "Retki on tiistaina. Ota eväät mukaan.",
      preprocessed: false,
    });
    expect(fallback.stats.rawFallbacks).toBe(1);

    const retryClient = new FakeLlmClient("openai", "gpt-5.6-luna", [
      '{"relevant":true,"summary":"Retki tiistaina; eväät mukaan."}',
    ]);
    const retry = await preprocessMessages(
      makeStudent(),
      [makeMessage()],
      retryClient,
      { cacheRoot },
    );

    expect(retry.stats.generated).toBe(1);
    expect(retry.messages[0]?.preprocessed).toBe(true);
    expect(retryClient.calls).toHaveLength(1);
  });

  test("treats malformed JSON as a preprocessing failure", async () => {
    const llm = new FakeLlmClient("openai", "gpt-5.6-luna", ["not-json"]);
    const result = await preprocessMessages(
      makeStudent(),
      [makeMessage()],
      llm,
      {
        cacheRoot,
      },
    );

    expect(result.stats.rawFallbacks).toBe(1);
    expect(result.messages[0]?.preprocessed).toBe(false);
  });

  test("does not persist summaries when caching is disabled", async () => {
    const llm = new FakeLlmClient("openai", "gpt-5.6-luna", [
      '{"relevant":true,"summary":"First"}',
      '{"relevant":true,"summary":"Second"}',
    ]);
    const options = { cacheRoot, cacheEnabled: false };

    await preprocessMessages(makeStudent(), [makeMessage()], llm, options);
    await preprocessMessages(makeStudent(), [makeMessage()], llm, options);

    expect(llm.calls).toHaveLength(2);
  });
});
