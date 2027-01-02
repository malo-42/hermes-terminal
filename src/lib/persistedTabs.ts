import type { SessionKind } from "../types";
import { MAX_TAB_TITLE_LENGTH, sanitizeTabTitle } from "./tabTitle";

/** What survives an app restart for one tab (the PTY itself never survives). */
export interface SavedTab {
  kind: SessionKind;
  container: string | null;
  title: string;
  customTitle: boolean;
  /** Pre-typed Bash command, for Config / note (vim) tabs. */
  command: string | null;
  /** Hermes conversation reopened with `--resume`. */
  resumeId: string | null;
  /** Stable key used to focus an already-open Config or note tab. */
  fileKey: string | null;
}

const MAX_SAVED_TABS = 50;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const FILE_KEY_PATTERN = /^[A-Za-z0-9_.:-]{1,120}$/;

function isKind(value: unknown): value is SessionKind {
  return value === "hermes" || value === "bash" || value === "container";
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

/** Parses `localStorage` content defensively; anything invalid is dropped. */
export function parseSavedTabs(raw: string | null): SavedTab[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];

  const tabs: SavedTab[] = [];
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    const value = entry as Record<string, unknown>;
    if (!isKind(value.kind)) continue;

    let container: string | null = null;
    if (value.kind === "container") {
      container = text(value.container, 120);
      if (!container || !container.startsWith("hermes-") || /\s/.test(container)) continue;
    }

    const fallbackTitle = value.kind === "hermes" ? "Hermes" : value.kind === "bash" ? "Bash" : "Hermes Container";
    const title = sanitizeTabTitle(
      typeof value.title === "string" ? value.title : fallbackTitle,
      fallbackTitle,
    ).slice(0, MAX_TAB_TITLE_LENGTH);
    const command = text(value.command, 500);
    const resumeId = typeof value.resumeId === "string" && ID_PATTERN.test(value.resumeId) ? value.resumeId : null;
    const fileKey = typeof value.fileKey === "string" && FILE_KEY_PATTERN.test(value.fileKey) ? value.fileKey : null;

    tabs.push({
      kind: value.kind,
      container,
      title,
      customTitle: value.customTitle === true,
      command: value.kind === "bash" ? command : null,
      resumeId: value.kind === "hermes" ? resumeId : null,
      fileKey,
    });
    if (tabs.length >= MAX_SAVED_TABS) break;
  }
  return tabs;
}

export function serializeSavedTabs(tabs: SavedTab[]): string {
  return JSON.stringify(tabs.slice(0, MAX_SAVED_TABS));
}
