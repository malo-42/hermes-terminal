import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type { AppConfig, Conversation, CreateSessionRequest, NoteInfo, SessionKind } from "./types";

interface HarnessState {
  containers: string[];
  listContainersError: string | null;
  listContainersDelayMs: number;
  createErrorByKind: Partial<Record<SessionKind, string>>;
  closeAllDelayMs: number;
  closeSessionDelayMs: number;
  createDelayMs: number;
  clipboardText: string;
  maximized: boolean;
  destroyed: boolean;
  minimized: number;
  dragCalls: number;
  created: CreateSessionRequest[];
  writes: Array<{ id: string; data: string }>;
  resizes: Array<{ id: string; cols: number; rows: number }>;
  closed: string[];
  closeAllCalls: number;
  foregroundBySession: Record<string, "hermes" | "bash" | "container" | "other" | null>;
  config: AppConfig;
  configError: string | null;
  syncReasoningCalls: boolean[];
  notes: NoteInfo[];
  noteContents: Record<string, string>;
  createNoteError: string | null;
  conversations: Conversation[];
  listConversationsError: string | null;
  conversationLimits: number[];
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function promptFor(request: CreateSessionRequest): string {
  if (request.kind === "container") {
    return `\x1b[32mcontainer:${request.container}\x1b[0m\r\n/ $ `;
  }
  if (request.kind === "hermes") {
    return "\x1b[33mHermes ready\x1b[0m\r\n❯ ";
  }
  return "\x1b[36mbash ready\x1b[0m\r\nuser@wsl:~$ ";
}

/**
 * Browser-only harness loaded by ?e2e in dev mode. It replaces Tauri IPC with
 * a scriptable in-memory backend so Playwright can exercise the real UI,
 * xterm.js, keyboard routing and modal flows without Windows/WSL.
 */
export function installE2eHarness(): void {
  mockWindows("main");

  const state: HarnessState = {
    containers: [],
    listContainersError: null,
    listContainersDelayMs: 0,
    createErrorByKind: {},
    closeAllDelayMs: 0,
    closeSessionDelayMs: 0,
    createDelayMs: 0,
    clipboardText: "",
    maximized: false,
    destroyed: false,
    minimized: 0,
    dragCalls: 0,
    created: [],
    writes: [],
    resizes: [],
    closed: [],
    closeAllCalls: 0,
    foregroundBySession: {},
    config: { fontSize: 15, scrollback: 10_000, maxConversations: 10, showReasoning: false },
    configError: null,
    syncReasoningCalls: [],
    notes: [],
    noteContents: {},
    createNoteError: null,
    conversations: [],
    listConversationsError: null,
    conversationLimits: [],
  };

  mockIPC(
    async (cmd, args) => {
      const payload = (args ?? {}) as Record<string, unknown>;

      switch (cmd) {
        case "plugin:window|is_maximized":
          return state.maximized;
        case "plugin:window|toggle_maximize":
          state.maximized = !state.maximized;
          return null;
        case "plugin:window|minimize":
          state.minimized += 1;
          return null;
        case "plugin:window|start_dragging":
          state.dragCalls += 1;
          return null;
        case "plugin:window|close":
          setTimeout(() => {
            void emit("tauri://close-requested", null);
          }, 0);
          return null;
        case "plugin:window|destroy":
          state.destroyed = true;
          return null;

        case "plugin:clipboard-manager|write_text":
          state.clipboardText = String(payload.text ?? "");
          return null;
        case "plugin:clipboard-manager|read_text":
          return state.clipboardText;

        case "list_containers": {
          if (state.listContainersDelayMs > 0) await delay(state.listContainersDelayMs);
          if (state.listContainersError) throw state.listContainersError;
          return [...state.containers];
        }

        case "get_session_activity": {
          const id = String(payload.id ?? "");
          const activity = state.foregroundBySession[id] ?? null;
          return activity === "other" ? null : activity;
        }

        case "create_session": {
          const request = payload.request as CreateSessionRequest;
          state.created.push(request);
          if (state.createDelayMs > 0) await delay(state.createDelayMs);
          const failure = state.createErrorByKind[request.kind];
          if (failure) throw failure;
          await emit("terminal:output", {
            id: request.id,
            data: toBase64(promptFor(request)),
          });
          return null;
        }

        case "write_to_session":
          state.writes.push({
            id: String(payload.id ?? ""),
            data: String(payload.data ?? ""),
          });
          return null;

        case "resize_session":
          state.resizes.push({
            id: String(payload.id ?? ""),
            cols: Number(payload.cols ?? 0),
            rows: Number(payload.rows ?? 0),
          });
          return null;

        case "close_session": {
          if (state.closeSessionDelayMs > 0) await delay(state.closeSessionDelayMs);
          state.closed.push(String(payload.id ?? ""));
          return null;
        }

        case "close_all_sessions":
          state.closeAllCalls += 1;
          if (state.closeAllDelayMs > 0) await delay(state.closeAllDelayMs);
          return null;

        case "load_config": {
          if (state.configError) throw state.configError;
          return { ...state.config };
        }

        case "sync_reasoning": {
          state.syncReasoningCalls.push(Boolean(payload.enabled));
          return null;
        }

        case "list_notes":
          return state.notes.map((note) => ({ ...note }));

        case "create_note": {
          if (state.createNoteError) throw state.createNoteError;
          const title = String(payload.title ?? "").trim();
          if (!title) throw "Note name is required.";
          const base =
            title
              .toLowerCase()
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "")
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-+|-+$/g, "")
              .slice(0, 60) || "note";
          let name = `${base}.md`;
          let suffix = 2;
          while (state.notes.some((note) => note.name === name)) {
            name = `${base}-${suffix}.md`;
            suffix += 1;
          }
          state.notes.unshift({ name });
          state.noteContents[name] = `# ${title}\n\n`;
          return { name };
        }

        case "read_note": {
          const name = String(payload.name ?? "");
          if (state.noteContents[name] !== undefined) return state.noteContents[name];
          if (state.notes.some((note) => note.name === name)) {
            return `# ${name.replace(/\.md$/, "")}\n\n`;
          }
          throw `Could not read note "${name}".`;
        }

        case "list_conversations": {
          const limit = Math.max(1, Math.min(Number(payload.limit ?? 10) || 10, 100));
          state.conversationLimits.push(limit);
          if (state.listConversationsError) throw state.listConversationsError;
          return state.conversations.slice(0, limit).map((item) => ({ ...item }));
        }

        default:
          console.warn("[e2e] unhandled IPC command:", cmd);
          return null;
      }
    },
    { shouldMockEvents: true },
  );

  const api = {
    state,
    exitSession(id: string) {
      return emit("terminal:exit", { id });
    },
    emitOutput(id: string, text: string) {
      return emit("terminal:output", { id, data: toBase64(text) });
    },
  };

  (window as unknown as { __E2E__: typeof api }).__E2E__ = api;
}
