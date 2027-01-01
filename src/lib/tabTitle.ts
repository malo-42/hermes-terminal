import type { SessionKind } from "../types";

export const MAX_TAB_TITLE_LENGTH = 48;

export function defaultTabTitle(kind: SessionKind, container?: string | null): string {
  if (kind === "hermes") return "Hermes";
  if (kind === "bash") return "Bash";
  const name = (container ?? "").trim();
  return name ? `Container · ${name}` : "Container";
}

/** Trims, limits and falls back to the previous title when the input is empty. */
export function sanitizeTabTitle(input: string, fallback: string): string {
  const compact = input.replace(/\s+/g, " ").trim().slice(0, MAX_TAB_TITLE_LENGTH).trim();
  return compact || fallback;
}
