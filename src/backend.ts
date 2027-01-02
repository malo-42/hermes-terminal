import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow, type CloseRequestedEvent } from "@tauri-apps/api/window";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import type {
  AppConfig,
  Conversation,
  CreateSessionRequest,
  ExitEvent,
  NoteInfo,
  OutputEvent,
  SessionActivity,
} from "./types";

// Resolved lazily: Tauri's window metadata may be installed by the test
// harness after this module has been imported.
function currentWindow() {
  return getCurrentWindow();
}

export const backend = {
  createSession(request: CreateSessionRequest): Promise<void> {
    return invoke("create_session", { request });
  },

  writeToSession(id: string, data: string): Promise<void> {
    return invoke("write_to_session", { id, data });
  },

  resizeSession(id: string, cols: number, rows: number): Promise<void> {
    return invoke("resize_session", { id, cols, rows });
  },

  closeSession(id: string): Promise<void> {
    return invoke("close_session", { id });
  },

  closeAllSessions(): Promise<void> {
    return invoke("close_all_sessions");
  },

  listContainers(): Promise<string[]> {
    return invoke<string[]>("list_containers");
  },

  getSessionActivity(id: string): Promise<SessionActivity | null> {
    return invoke<SessionActivity | null>("get_session_activity", { id });
  },

  loadConfig(): Promise<AppConfig> {
    return invoke<AppConfig>("load_config");
  },

  syncReasoning(enabled: boolean): Promise<void> {
    return invoke("sync_reasoning", { enabled });
  },

  listNotes(): Promise<NoteInfo[]> {
    return invoke<NoteInfo[]>("list_notes");
  },

  createNote(title: string): Promise<NoteInfo> {
    return invoke<NoteInfo>("create_note", { title });
  },

  readNote(name: string): Promise<string> {
    return invoke<string>("read_note", { name });
  },

  listConversations(limit: number): Promise<Conversation[]> {
    return invoke<Conversation[]>("list_conversations", { limit });
  },

  onOutput(callback: (event: OutputEvent) => void): Promise<UnlistenFn> {
    return listen<OutputEvent>("terminal:output", (event) => callback(event.payload));
  },

  onExit(callback: (event: ExitEvent) => void): Promise<UnlistenFn> {
    return listen<ExitEvent>("terminal:exit", (event) => callback(event.payload));
  },

  readClipboardText(): Promise<string> {
    return readText();
  },

  writeClipboardText(text: string): Promise<void> {
    return writeText(text);
  },

  window: {
    minimize(): Promise<void> {
      return currentWindow().minimize();
    },

    toggleMaximize(): Promise<void> {
      return currentWindow().toggleMaximize();
    },

    isMaximized(): Promise<boolean> {
      return currentWindow().isMaximized();
    },

    close(): Promise<void> {
      return currentWindow().close();
    },

    destroy(): Promise<void> {
      return currentWindow().destroy();
    },

    startDragging(): Promise<void> {
      return currentWindow().startDragging();
    },

    onCloseRequested(handler: (event: CloseRequestedEvent) => void): Promise<UnlistenFn> {
      return currentWindow().onCloseRequested(handler);
    },

    onResized(handler: () => void): Promise<UnlistenFn> {
      return currentWindow().onResized(() => handler());
    },
  },
};
