import type { SessionKind } from "../types";

export const MAX_TAB_TITLE_LENGTH = 48;

export function defaultTabTitle(kind: SessionKind): string {
  if (kind === "hermes") return "Hermes";
  if (kind === "bash") return "Bash";
  return "Hermes Container";
}

/** Trims, limits and falls back to the previous title when the input is empty. */
export function sanitizeTabTitle(input: string, fallback: string): string {
  const compact = input.replace(/\s+/g, " ").trim().slice(0, MAX_TAB_TITLE_LENGTH).trim();
  return compact || fallback;
}
