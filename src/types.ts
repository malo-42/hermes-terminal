export type SessionKind = "hermes" | "bash" | "container";

export interface CreateSessionRequest {
  id: string;
  kind: SessionKind;
  container: string | null;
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

export const MENU_KINDS: readonly SessionKind[] = ["hermes", "bash", "container"] as const;
