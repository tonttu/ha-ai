import type { LlmUsageRecord, LlmUsageSnapshot } from "./llm-usage";
import type { LlmPricing, LlmProvider } from "./types";

const TOKENS_PER_MILLION = 1_000_000;
const STALE_AFTER_DAYS = 90;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1_000;

export interface ModelPriceCatalogEntry {
  provider: LlmProvider;
  model: string;
  currency: "USD";
  pricing: LlmPricing;
  sourceUrl: string;
  verifiedAt: string;
}

export const MODEL_PRICE_CATALOG: readonly ModelPriceCatalogEntry[] = [
  {
    provider: "openai",
    model: "gpt-5.6-luna",
    currency: "USD",
    pricing: {
      inputPerMillionUsd: 0.2,
      cachedInputPerMillionUsd: 0.02,
      cacheWriteInputPerMillionUsd: 0.25,
      outputPerMillionUsd: 1.2,
      longContext: {
        thresholdTokens: 272_000,
        inputMultiplier: 2,
        outputMultiplier: 1.5,
      },
    },
    sourceUrl: "https://developers.openai.com/api/docs/models/gpt-5.6-luna",
    verifiedAt: "2026-08-09",
  },
  {
    provider: "gemini",
    model: "gemini-2.5-flash",
    currency: "USD",
    pricing: {
      inputPerMillionUsd: 0.3,
      cachedInputPerMillionUsd: 0.03,
      cacheWriteInputPerMillionUsd: 0.3,
      outputPerMillionUsd: 2.5,
    },
    sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedAt: "2026-08-09",
  },
] as const;

export interface LlmPricingSelection {
  provider: LlmProvider;
  model: string;
  override?: LlmPricing;
}

export interface LlmPricingSource {
  provider: LlmProvider;
  model: string;
  currency: "USD";
  origin: "catalog" | "override";
  verifiedAt?: string;
  sourceUrl?: string;
}

export interface LlmRunCostSummary {
  totalCalls: number;
  meteredCalls: number;
  failedCalls: number;
  unmeteredCalls: number;
  unpricedCalls: number;
  pricedCalls: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  costUsd: number;
  pricingSources: LlmPricingSource[];
  warnings: string[];
}

interface ResolvedPricing {
  pricing: LlmPricing;
  source: LlmPricingSource;
}

/** Price and aggregate all metered calls in a run. */
export function summarizeLlmRunCost(
  snapshot: LlmUsageSnapshot,
  selection: LlmPricingSelection,
  now: Date = new Date(),
): LlmRunCostSummary {
  let costUsd = 0;
  let pricedCalls = 0;
  let unpricedCalls = 0;
  const pricingSources = new Map<string, LlmPricingSource>();

  for (const record of snapshot.records) {
    const resolved = resolvePricing(record, selection);
    if (!resolved) {
      unpricedCalls += 1;
      continue;
    }

    costUsd += calculateRecordCost(record, resolved.pricing);
    pricedCalls += 1;
    pricingSources.set(pricingSourceKey(resolved.source), resolved.source);
  }

  const sources = [...pricingSources.values()];
  const warnings = sources.flatMap((source) =>
    source.origin === "catalog" &&
    source.verifiedAt &&
    isOlderThanDays(source.verifiedAt, now, STALE_AFTER_DAYS)
      ? [
          `LLM pricing for ${source.provider}/${source.model} was last verified ${source.verifiedAt}; update the catalog before relying on this estimate.`,
        ]
      : [],
  );

  return {
    totalCalls:
      snapshot.records.length +
      snapshot.failedCalls.length +
      snapshot.unmeteredCalls.length,
    meteredCalls: snapshot.records.length,
    failedCalls: snapshot.failedCalls.length,
    unmeteredCalls: snapshot.unmeteredCalls.length,
    unpricedCalls,
    pricedCalls,
    inputTokens: sum(snapshot.records, "inputTokens"),
    cachedInputTokens: sum(snapshot.records, "cachedInputTokens"),
    cacheWriteInputTokens: sum(snapshot.records, "cacheWriteInputTokens"),
    outputTokens: sum(snapshot.records, "outputTokens"),
    reasoningTokens: sum(snapshot.records, "reasoningTokens"),
    totalTokens: sum(snapshot.records, "totalTokens"),
    costUsd,
    pricingSources: sources,
    warnings,
  };
}

/** Format the single run-level usage line emitted by the integration. */
export function formatLlmRunCost(summary: LlmRunCostSummary): string {
  const inputDetails = [
    `${formatTokens(summary.cachedInputTokens)} cached`,
    `${formatTokens(summary.cacheWriteInputTokens)} cache-write`,
  ].join(", ");
  const outputDetails = `${formatTokens(summary.reasoningTokens)} reasoning`;
  const sections = [
    `LLM usage: ${summary.totalCalls} ${summary.totalCalls === 1 ? "call" : "calls"}`,
    `input ${formatTokens(summary.inputTokens)} (${inputDetails})`,
    `output ${formatTokens(summary.outputTokens)} (${outputDetails})`,
    formatCost(summary),
  ];

  const source = formatPricingSource(summary.pricingSources);
  if (source) sections.push(source);

  const excluded = formatExcludedCalls(summary);
  if (excluded) sections.push(excluded);

  return sections.join(" | ");
}

function resolvePricing(
  record: LlmUsageRecord,
  selection: LlmPricingSelection,
): ResolvedPricing | undefined {
  if (
    selection.override &&
    record.provider === selection.provider &&
    record.requestedModel === selection.model
  ) {
    return {
      pricing: selection.override,
      source: {
        provider: selection.provider,
        model: selection.model,
        currency: "USD",
        origin: "override",
      },
    };
  }

  const actualMatch = record.actualModel
    ? findCatalogEntry(record.provider, record.actualModel)
    : undefined;
  const catalogEntry =
    actualMatch ?? findCatalogEntry(record.provider, record.requestedModel);
  if (!catalogEntry) return undefined;

  return {
    pricing: catalogEntry.pricing,
    source: {
      provider: catalogEntry.provider,
      model: catalogEntry.model,
      currency: catalogEntry.currency,
      origin: "catalog",
      verifiedAt: catalogEntry.verifiedAt,
      sourceUrl: catalogEntry.sourceUrl,
    },
  };
}

function findCatalogEntry(
  provider: LlmProvider,
  model: string,
): ModelPriceCatalogEntry | undefined {
  return MODEL_PRICE_CATALOG.find(
    (entry) => entry.provider === provider && entry.model === model,
  );
}

function calculateRecordCost(
  record: LlmUsageRecord,
  pricing: LlmPricing,
): number {
  const cachedInputTokens = Math.min(
    record.cachedInputTokens,
    record.inputTokens,
  );
  const cacheWriteInputTokens = Math.min(
    record.cacheWriteInputTokens,
    record.inputTokens - cachedInputTokens,
  );
  const regularInputTokens = Math.max(
    0,
    record.inputTokens - cachedInputTokens - cacheWriteInputTokens,
  );
  const useLongContextRates =
    pricing.longContext !== undefined &&
    record.inputTokens > pricing.longContext.thresholdTokens;
  const inputMultiplier = useLongContextRates
    ? (pricing.longContext?.inputMultiplier ?? 1)
    : 1;
  const outputMultiplier = useLongContextRates
    ? (pricing.longContext?.outputMultiplier ?? 1)
    : 1;

  const inputCost =
    regularInputTokens * pricing.inputPerMillionUsd +
    cachedInputTokens * pricing.cachedInputPerMillionUsd +
    cacheWriteInputTokens * pricing.cacheWriteInputPerMillionUsd;
  const outputCost = record.outputTokens * pricing.outputPerMillionUsd;

  return (
    (inputCost * inputMultiplier + outputCost * outputMultiplier) /
    TOKENS_PER_MILLION
  );
}

function formatCost(summary: LlmRunCostSummary): string {
  if (summary.totalCalls === 0) {
    return "estimated list-price cost $0.000000 USD";
  }
  if (summary.pricedCalls === 0) {
    return "estimated list-price cost unavailable";
  }

  const cost = `estimated list-price cost $${summary.costUsd.toFixed(6)} USD`;
  return summary.unpricedCalls > 0
    ? `${cost} for ${summary.pricedCalls} priced ${summary.pricedCalls === 1 ? "call" : "calls"}`
    : cost;
}

function formatPricingSource(sources: LlmPricingSource[]): string | undefined {
  if (sources.length === 0) return undefined;
  if (sources.length > 1) return `${sources.length} pricing sources`;

  const source = sources[0];
  if (!source) return undefined;
  return source.origin === "override"
    ? `rates from config override for ${source.provider}/${source.model}`
    : `rates for ${source.provider}/${source.model} verified ${source.verifiedAt}`;
}

function formatExcludedCalls(summary: LlmRunCostSummary): string | undefined {
  const parts: string[] = [];
  if (summary.unpricedCalls > 0) {
    parts.push(`${summary.unpricedCalls} unpriced`);
  }
  if (summary.unmeteredCalls > 0) {
    parts.push(`${summary.unmeteredCalls} without usage`);
  }
  if (summary.failedCalls > 0) {
    parts.push(`${summary.failedCalls} failed`);
  }
  return parts.length > 0 ? `excluded calls: ${parts.join(", ")}` : undefined;
}

function pricingSourceKey(source: LlmPricingSource): string {
  return `${source.origin}:${source.provider}:${source.model}:${source.currency}:${source.verifiedAt ?? ""}`;
}

function isOlderThanDays(date: string, now: Date, days: number): boolean {
  const verifiedAt = Date.parse(`${date}T00:00:00Z`);
  return (
    Number.isFinite(verifiedAt) &&
    now.getTime() - verifiedAt > days * MILLISECONDS_PER_DAY
  );
}

function sum(
  records: LlmUsageRecord[],
  key:
    | "inputTokens"
    | "cachedInputTokens"
    | "cacheWriteInputTokens"
    | "outputTokens"
    | "reasoningTokens"
    | "totalTokens",
): number {
  return records.reduce((total, record) => total + record[key], 0);
}

function formatTokens(tokens: number): string {
  return tokens.toLocaleString("en-US");
}
