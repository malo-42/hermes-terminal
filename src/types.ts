export type SessionKind = "hermes" | "bash" | "container";

/** Foreground state reported by the backend for a WSL session. */
export type SessionActivity = "hermes" | "bash" | "container";

export interface CreateSessionRequest {
  id: string;
  kind: SessionKind;
  container: string | null;
  /** Command pre-typed in a Bash tab (used for Config / notes in vim). */
  command?: string | null;
  /** Hermes session ID reopened with `hermes --resume <id>`. */
  resumeId?: string | null;
  cols: number;
  rows: number;
}

export interface OutputEvent {
  id: string;
  data: string;
}

export interface ExitEvent {
  id: string;
}

/** Settings read from `~/.config/hermes-terminal/config.json`. */
export interface AppConfig {
  fontSize: number;
  scrollback: number;
  maxConversations: number;
  showReasoning: boolean;
}

export interface NoteInfo {
  /** File name inside `~/.config/hermes-terminal/notes`, including `.md`. */
  name: string;
}

export interface Conversation {
  id: string;
  title: string;
  source: string;
  /** Unix epoch seconds of the last message, or 0 when unknown. */
  lastActive: number;
  messageCount: number;
}

export const MENU_KINDS: readonly SessionKind[] = ["hermes", "bash", "container"] as const;
