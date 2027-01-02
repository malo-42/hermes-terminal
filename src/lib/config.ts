import type { AppConfig } from "../types";

export const DEFAULT_CONFIG: AppConfig = {
  fontSize: 15,
  scrollback: 10_000,
  maxConversations: 10,
  showReasoning: false,
};

const LIMITS = {
  fontSize: [8, 40],
  scrollback: [100, 200_000],
  maxConversations: [1, 100],
} as const;

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/** Coerces whatever the backend returned into a valid, complete config. */
export function normalizeConfig(value: unknown): AppConfig {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<Record<keyof AppConfig, unknown>>;
  return {
    fontSize: clamp(raw.fontSize, DEFAULT_CONFIG.fontSize, ...LIMITS.fontSize),
    scrollback: clamp(raw.scrollback, DEFAULT_CONFIG.scrollback, ...LIMITS.scrollback),
    maxConversations: clamp(
      raw.maxConversations,
      DEFAULT_CONFIG.maxConversations,
      ...LIMITS.maxConversations,
    ),
    showReasoning:
      typeof raw.showReasoning === "boolean" ? raw.showReasoning : DEFAULT_CONFIG.showReasoning,
  };
}
