import { backend } from "./backend";
import { DEFAULT_CONFIG } from "./lib/config";
import { formatRelativeTime } from "./lib/time";
import type { AppConfig, Conversation, NoteInfo } from "./types";

export interface SidebarCallbacks {
  openConfig(): void;
  previewNote(note: NoteInfo, content: string): void;
  resumeConversation(conversation: Conversation): void;
  showError(title: string, message: string): void;
  onToggle(open: boolean): void;
}

function mustElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`UI element not found: #${id}`);
  return element as T;
}

function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export function noteDisplayName(note: NoteInfo): string {
  return note.name.replace(/\.md$/i, "");
}

/** Prefers the note's first Markdown heading, falling back to its file stem. */
export function noteTitleFromContent(name: string, content: string): string {
  const heading = /^\s{0,3}#\s+(.+?)\s*#*\s*$/m.exec(content);
  const title = heading?.[1]?.replace(/\s+/g, " ").trim();
  return title ? title.slice(0, 80) : noteDisplayName({ name });
}

/**
 * Left sidebar: notes (create + Markdown preview), the config file (opens in
 * vim), and recent Hermes conversations (resume in a new Hermes tab).
 */
export class SidebarController {
  private readonly sidebar = mustElement<HTMLElement>("sidebar");
  private readonly toggleButton = mustElement<HTMLButtonElement>("sidebar-toggle");
  private readonly notesList = mustElement<HTMLDivElement>("notes-list");
  private readonly conversationsList = mustElement<HTMLDivElement>("conversations-list");
  private readonly newNoteButton = mustElement<HTMLButtonElement>("new-note");
  private readonly newNoteForm = mustElement<HTMLFormElement>("new-note-form");
  private readonly newNoteInput = mustElement<HTMLInputElement>("new-note-input");
  private readonly newNoteError = mustElement<HTMLParagraphElement>("new-note-error");
  private readonly cancelNoteButton = mustElement<HTMLButtonElement>("cancel-note");
  private readonly configFileButton = mustElement<HTMLButtonElement>("config-file");
  private readonly configErrorEl = mustElement<HTMLParagraphElement>("config-error");
  private readonly refreshConversationsButton =
    mustElement<HTMLButtonElement>("refresh-conversations");

  private config: AppConfig = DEFAULT_CONFIG;
  private notes: NoteInfo[] = [];
  private notesError: string | null = null;
  private notesLoaded = false;
  private creatingNote = false;

  private conversations: Conversation[] = [];
  private conversationsError: string | null = null;
  private conversationsLoaded = false;
  private conversationsInFlight = false;
  private conversationsQueued = false;

  constructor(private readonly callbacks: SidebarCallbacks) {
    this.newNoteButton.addEventListener("click", () => this.openNewNoteForm());
    this.cancelNoteButton.addEventListener("click", () => this.closeNewNoteForm());
    this.newNoteForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.submitNewNote();
    });
    this.newNoteInput.addEventListener("keydown", (event) => {
      if (event.code === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.closeNewNoteForm();
      }
    });
    this.configFileButton.addEventListener("click", () => this.callbacks.openConfig());
    this.refreshConversationsButton.addEventListener("click", () => {
      void this.refreshConversations();
    });
  }

  get isOpen(): boolean {
    return !this.sidebar.hidden;
  }

  setOpen(open: boolean, notify = true): void {
    if (open === this.isOpen) return;
    this.sidebar.hidden = !open;
    this.toggleButton.setAttribute("aria-expanded", String(open));
    if (open && notify) {
      void this.refreshConversationsIfStale();
      void this.refreshNotes();
    }
    if (notify) this.callbacks.onToggle(open);
  }

  setInert(on: boolean): void {
    this.sidebar.inert = on;
  }

  toggle(): void {
    this.setOpen(!this.isOpen);
  }

  setConfig(config: AppConfig, error: string | null): void {
    const limitChanged = config.maxConversations !== this.config.maxConversations;
    this.config = config;
    this.configErrorEl.textContent = error ?? "";
    this.configErrorEl.hidden = error === null;
    this.renderConversations();
    if (limitChanged && this.conversationsLoaded) void this.refreshConversations();
  }

  async refreshNotes(): Promise<void> {
    try {
      const notes = await backend.listNotes();
      this.notes = Array.isArray(notes) ? notes.filter((note) => note && typeof note.name === "string") : [];
      this.notesError = null;
    } catch (error) {
      this.notesError = errorMessage(error);
    }
    this.notesLoaded = true;
    this.renderNotes();
  }

  async refreshConversations(): Promise<void> {
    if (this.conversationsInFlight) {
      // Coalesce bursts (config change + window focus) into one follow-up call.
      this.conversationsQueued = true;
      return;
    }
    this.conversationsInFlight = true;
    this.renderConversations();
    try {
      const conversations = await backend.listConversations(this.config.maxConversations);
      this.conversations = Array.isArray(conversations)
        ? conversations.filter((item) => item && typeof item.id === "string").slice(0, this.config.maxConversations)
        : [];
      this.conversationsError = null;
    } catch (error) {
      this.conversationsError = errorMessage(error);
    }
    this.conversationsInFlight = false;
    this.conversationsLoaded = true;
    this.renderConversations();
    if (this.conversationsQueued) {
      this.conversationsQueued = false;
      void this.refreshConversations();
    }
  }

  private async refreshConversationsIfStale(): Promise<void> {
    if (!this.conversationsLoaded || this.conversationsError) void this.refreshConversations();
  }

  private renderNotes(): void {
    const fragment = document.createDocumentFragment();

    if (this.notesError) {
      const error = document.createElement("p");
      error.className = "sidebar-error";
      error.textContent = this.notesError;
      fragment.append(error);
    }

    if (this.notes.length === 0) {
      if (!this.notesError) {
        const empty = document.createElement("p");
        empty.className = "sidebar-empty";
        empty.textContent = this.notesLoaded ? "No notes yet. Click + to create one." : "Loading…";
        fragment.append(empty);
      }
    } else {
      for (const note of this.notes) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "sidebar-item";
        item.dataset.note = note.name;
        item.title = note.name;
        const label = document.createElement("span");
        label.className = "sidebar-item-label";
        label.textContent = noteDisplayName(note);
        item.append(label);
        item.addEventListener("click", () => void this.openNote(note));
        fragment.append(item);
      }
    }

    this.notesList.replaceChildren(fragment);
  }

  private renderConversations(): void {
    const fragment = document.createDocumentFragment();
    const visible = this.conversations.slice(0, this.config.maxConversations);

    for (const conversation of visible) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "sidebar-item";
      item.dataset.conversation = conversation.id;
      item.title = conversation.title || "Untitled conversation";

      const title = document.createElement("span");
      title.className = "sidebar-item-label";
      title.textContent = conversation.title.trim() || "Untitled conversation";

      const meta = document.createElement("span");
      meta.className = "sidebar-item-meta";
      meta.textContent = formatRelativeTime(conversation.lastActive);

      item.append(title, meta);
      item.addEventListener("click", () => this.callbacks.resumeConversation(conversation));
      fragment.append(item);
    }

    if (visible.length === 0) {
      const empty = document.createElement("p");
      empty.className = "sidebar-empty";
      if (this.conversationsInFlight) {
        empty.textContent = "Loading…";
      } else if (this.conversationsError) {
        empty.textContent = "Conversations could not be loaded.";
      } else {
        empty.textContent = this.conversationsLoaded ? "No conversations yet." : "Loading…";
      }
      fragment.append(empty);
    }

    if (this.conversationsError) {
      const error = document.createElement("p");
      error.className = "sidebar-error";
      error.textContent = this.conversationsError;
      fragment.append(error);
    }

    this.conversationsList.replaceChildren(fragment);
  }

  private openNewNoteForm(): void {
    this.newNoteForm.hidden = false;
    this.newNoteError.hidden = true;
    this.newNoteError.textContent = "";
    this.newNoteInput.value = "";
    this.newNoteInput.focus();
  }

  private closeNewNoteForm(): void {
    this.newNoteForm.hidden = true;
    this.newNoteError.hidden = true;
    this.newNoteInput.value = "";
  }

  private showNoteFormError(message: string): void {
    this.newNoteError.textContent = message;
    this.newNoteError.hidden = false;
  }

  private async submitNewNote(): Promise<void> {
    if (this.creatingNote) return;
    const title = this.newNoteInput.value.trim();
    if (!title) {
      this.showNoteFormError("Note name is required.");
      return;
    }

    this.creatingNote = true;
    try {
      const note = await backend.createNote(title);
      this.closeNewNoteForm();
      await this.refreshNotes();
      const content = await backend.readNote(note.name);
      this.callbacks.previewNote(note, content);
    } catch (error) {
      this.showNoteFormError(errorMessage(error));
    } finally {
      this.creatingNote = false;
    }
  }

  private async openNote(note: NoteInfo): Promise<void> {
    try {
      const content = await backend.readNote(note.name);
      this.callbacks.previewNote(note, content);
    } catch (error) {
      this.callbacks.showError("Could not open the note", errorMessage(error));
    }
  }
}
