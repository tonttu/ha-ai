// Wilma integration configuration loader

import { type WilmaConfig, WilmaConfigSchema } from "./types";

/** Load and validate Wilma-specific configuration */
export function loadWilmaConfig(raw: unknown): WilmaConfig {
  try {
    return WilmaConfigSchema.parse(raw || {});
  } catch (err) {
    if (err instanceof Error) {
      throw new Error(`Invalid Wilma configuration: ${err.message}`);
    }
    throw err;
  }
}
