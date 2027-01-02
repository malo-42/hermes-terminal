import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import type { CloseRequestedEvent } from "@tauri-apps/api/window";
import { backend } from "./backend";
import { createContextMenu, type ContextMenuController } from "./contextMenu";
import { SearchController } from "./search";
import { noteDisplayName, noteTitleFromContent, SidebarController } from "./sidebar";
import type { AppConfig, ExitEvent, NoteInfo, OutputEvent, SessionKind } from "./types";
import { DEFAULT_CONFIG, normalizeConfig } from "./lib/config";
import { decodeBase64, normalizePaste } from "./lib/base64";
import { renderMarkdown } from "./lib/markdown";
import { parseSavedTabs, serializeSavedTabs, type SavedTab } from "./lib/persistedTabs";
import { resolveShortcut, type ShortcutAction } from "./lib/shortcuts";
import { neighborIndexAfterClose, reorderTabs } from "./lib/tabOrder";
import { defaultTabTitle, MAX_TAB_TITLE_LENGTH, sanitizeTabTitle } from "./lib/tabTitle";
import { wheelLines } from "./lib/wheelScroll";
import hermesLogoUrl from "./assets/logo-hermes.png";
import bashLogoUrl from "./assets/logo-bash.png";
import containerLogoUrl from "./assets/logo-container.png";

interface Tab {
  id: string;
  /** Kind chosen when the tab was opened; immutable. */
  kind: SessionKind;
  /** Current foreground activity; changes between "bash" and "hermes". */
  activity: SessionKind;
  container: string | null;
  title: string;
  customTitle: boolean;
  /** Pre-typed Bash command (Config / notes opened in vim). */
  command: string | null;
  /** Hermes conversation resumed with `--resume`. */
  resumeId: string | null;
  /** Stable key for Config ("config") and note ("note:<name>") tabs. */
  fileKey: string | null;
  pane: HTMLDivElement;
  mount: HTMLDivElement;
  loadingEl: HTMLDivElement;
  term: Terminal;
  fit: FitAddon;
  searchAddon: SearchAddon;
  live: boolean;
  liveAt: number;
  disposed: boolean;
  cols: number;
  rows: number;
  startPromise: Promise<void>;
}

interface OpenTabOptions {
  container?: string | null;
  title?: string;
  customTitle?: boolean;
  command?: string | null;
  resumeId?: string | null;
  fileKey?: string | null;
  activate?: boolean;
}

type ModalState =
  | { type: "busy"; title: string; message: string }
  | { type: "error"; title: string; message: string }
  | { type: "container-picker"; containers: string[] }
  | { type: "note"; name: string; content: string };

function mustElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`UI element not found: #${id}`);
  return element as T;
}

const titlebar = mustElement<HTMLElement>("titlebar");
const tabsEl = mustElement<HTMLDivElement>("tabs");
const newTabButton = mustElement<HTMLButtonElement>("new-tab");
const launcherToggle = mustElement<HTMLButtonElement>("launcher-toggle");
const btnMinimize = mustElement<HTMLButtonElement>("btn-minimize");
const btnMaximize = mustElement<HTMLButtonElement>("btn-maximize");
const btnClose = mustElement<HTMLButtonElement>("btn-close");
const stage = mustElement<HTMLElement>("stage");
const launcherMenu = mustElement<HTMLDivElement>("launcher-menu");
const modalRoot = mustElement<HTMLDivElement>("modal-root");
const contextMenuEl = mustElement<HTMLDivElement>("context-menu");
const searchElements = {
  bar: mustElement<HTMLDivElement>("search-bar"),
  input: mustElement<HTMLInputElement>("search-input"),
  count: mustElement<HTMLElement>("search-count"),
  prev: mustElement<HTMLButtonElement>("search-prev"),
  next: mustElement<HTMLButtonElement>("search-next"),
  close: mustElement<HTMLButtonElement>("search-close"),
};

const TABS_STORAGE_KEY = "hermes-terminal.tabs.v1";
const SIDEBAR_STORAGE_KEY = "hermes-terminal.sidebar.v1";
const CONFIG_RELOAD_INTERVAL_MS = 800;
const FOCUS_REFRESH_DELAY_MS = 150;

const tabs: Tab[] = [];
let activeId: string | null = null;
let renamingId: string | null = null;
let menuOpen = false;
let modalState: ModalState | null = null;
let modalToken = 0;
let quitting = false;
let closingApproved = false;
let draggedId: string | null = null;
let dropTarget: { id: string; after: boolean } | null = null;
let dragCandidate: { pointerId: number; startX: number; startY: number } | null = null;
let fitFrame = 0;
let maximizeCheck = 0;
let activityTimer = 0;
let activityPollInFlight = false;
let restoring = false;
let appConfig: AppConfig = DEFAULT_CONFIG;
let configError: string | null = null;
let syncedReasoning: boolean | null = null;
let lastConfigLoad = 0;
let focusRefreshTimer = 0;
let sidebar: SidebarController;
let search: SearchController;
let contextMenu: ContextMenuController;

const ACTIVITY_POLL_MS = 750;
const HERMES_START_GRACE_MS = 1800;

function isSessionKind(value: string | undefined): value is SessionKind {
  return value === "hermes" || value === "bash" || value === "container";
}

/** Logos are bundled with the app: Hermes mascot for Hermes, app icon for Bash,
 *  container logo for a shell inside a container. */
function logoForActivity(activity: SessionKind): string | null {
  if (activity === "hermes") return hermesLogoUrl;
  if (activity === "bash") return bashLogoUrl;
  if (activity === "container") return containerLogoUrl;
  return null;
}

function displayError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const part = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
  return `${part()}-${part()}-${part()}-${part()}`;
}

function findTab(id: string | null): Tab | undefined {
  if (!id) return undefined;
  return tabs.find((tab) => tab.id === id);
}

function activeTab(): Tab | undefined {
  return findTab(activeId);
}

function focusActiveTerminal(): void {
  if (modalState) return;
  const tab = activeTab();
  if (tab && !tab.disposed) tab.term.focus();
}

/* -------------------------------------------------------------------------- */
/* Terminal panes                                                             */
/* -------------------------------------------------------------------------- */

function createTab(
  id: string,
  kind: SessionKind,
  title: string,
  options: {
    container?: string | null;
    customTitle?: boolean;
    command?: string | null;
    resumeId?: string | null;
    fileKey?: string | null;
  } = {},
): Tab {
  const container = options.container ?? null;
  const pane = document.createElement("div");
  pane.className = "terminal-pane";
  pane.dataset.tabId = id;

  const mount = document.createElement("div");
  mount.className = "terminal-mount";

  const loadingEl = document.createElement("div");
  loadingEl.className = "terminal-loading";
  loadingEl.setAttribute("aria-hidden", "true");
  loadingEl.textContent = "Starting…";

  pane.append(mount, loadingEl);

  const term = new Terminal({
    fontFamily: '"Cascadia Mono", Consolas, "Courier New", monospace',
    fontSize: appConfig.fontSize,
    lineHeight: 1.2,
    letterSpacing: 0,
    cursorBlink: true,
    cursorStyle: "block",
    cursorInactiveStyle: "outline",
    scrollback: appConfig.scrollback,
    allowProposedApi: true,
    allowTransparency: false,
    theme: {
      background: "#0b0b0b",
      foreground: "#ffffff",
      cursor: "#ffaf00",
      cursorAccent: "#0b0b0b",
      selectionBackground: "#5a4308",
      selectionInactiveBackground: "#3a2c08",
      black: "#1c1c1c",
      red: "#ff6b6b",
      green: "#9ece6a",
      yellow: "#ffaf00",
      blue: "#416da8",
      magenta: "#bb9af7",
      cyan: "#4f9fb5",
      white: "#d9d9d9",
      brightBlack: "#6b6b6b",
      brightRed: "#ff8787",
      brightGreen: "#b9f27c",
      brightYellow: "#ffd166",
      brightBlue: "#5382c4",
      brightMagenta: "#d4b8ff",
      brightCyan: "#5fb3c9",
      brightWhite: "#ffffff",
    },
  });

  const fit = new FitAddon();
  term.loadAddon(fit);
  const searchAddon = new SearchAddon();
  term.loadAddon(searchAddon);

  // Wheel scrolling is owned here instead of by xterm.js' built-in handler.
  // With the built-in handler, output that arrives while the user wheels makes
  // xterm rewrite scrollTop every frame: the "ignore next scroll event" flag
  // then swallows the user's wheel, and scrolling back down only resumes
  // auto-follow when the viewport lands exactly on a bottom that keeps moving
  // while a response streams. Driving scrollLines()/scrollToBottom() directly
  // keeps both directions responsive and re-attaches to the bottom at once.
  let wheelPartial = 0;
  term.attachCustomWheelEventHandler((event) => {
    if (event.deltaY === 0 || event.shiftKey) return true;
    if (term.buffer.active.type !== "normal") return true;
    const screen = mount.querySelector<HTMLElement>(".xterm-screen");
    const rowHeight = screen && term.rows > 0 ? screen.clientHeight / term.rows : 0;
    if (rowHeight <= 0) return true;
    const multiplier = event.altKey ? (term.options.fastScrollSensitivity ?? 5) : 1;
    const sensitivity = (term.options.scrollSensitivity ?? 1) * multiplier;
    const { lines, partial } = wheelLines(
      event.deltaY,
      event.deltaMode,
      rowHeight,
      term.rows,
      wheelPartial,
      sensitivity,
    );
    wheelPartial = partial;
    event.preventDefault();
    if (lines === 0) return false;
    if (lines > 0) {
      const remaining = term.buffer.active.baseY - term.buffer.active.viewportY;
      if (lines >= remaining) {
        term.scrollToBottom();
      } else {
        term.scrollLines(lines);
      }
    } else {
      term.scrollLines(lines);
    }
    return false;
  });

  const tab: Tab = {
    id,
    kind,
    activity: kind,
    container,
    title,
    customTitle: options.customTitle === true,
    command: options.command ?? null,
    resumeId: options.resumeId ?? null,
    fileKey: options.fileKey ?? null,
    pane,
    mount,
    loadingEl,
    term,
    fit,
    searchAddon,
    live: false,
    liveAt: 0,
    disposed: false,
    cols: 0,
    rows: 0,
    startPromise: Promise.resolve(),
  };

  term.onData((data) => {
    if (!tab.live || tab.disposed) return;
    void backend.writeToSession(tab.id, data).catch(() => {
      // The session may have exited between the keypress and the IPC call.
    });
  });

  term.onResize(({ cols, rows }) => {
    tab.cols = cols;
    tab.rows = rows;
    if (tab.live && !tab.disposed) {
      void backend.resizeSession(tab.id, cols, rows).catch(() => {});
    }
  });

  return tab;
}

function fitTab(tab: Tab): void {
  if (tab.disposed || !tab.pane.classList.contains("active")) return;
  try {
    tab.fit.fit();
  } catch {
    // Layout is not ready yet; the ResizeObserver will try again.
  }
}

function scheduleFit(): void {
  if (fitFrame) return;
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0;
    const tab = activeTab();
    if (tab) fitTab(tab);
  });
}

function syncPanes(): void {
  for (const tab of tabs) {
    tab.pane.classList.toggle("active", tab.id === activeId);
  }
}

function activateTab(id: string): void {
  const tab = findTab(id);
  if (!tab) return;
  if (renamingId !== null) renamingId = null;
  if (search.isOpen) search.close(false);
  activeId = id;
  renderTabs();
  syncPanes();
  fitTab(tab);
  tab.term.focus();
}

function nextTab(delta: number): void {
  if (tabs.length === 0) return;
  const current = tabs.findIndex((tab) => tab.id === activeId);
  const base = current < 0 ? (delta > 0 ? -1 : 0) : current;
  const next = (base + delta + tabs.length) % tabs.length;
  const target = tabs[next];
  if (target) activateTab(target.id);
}

function removeTabUi(tab: Tab): void {
  if (tab.disposed) return;
  const index = tabs.indexOf(tab);
  if (index >= 0) tabs.splice(index, 1);

  const wasActive = activeId === tab.id;
  tab.disposed = true;
  if (renamingId === tab.id) renamingId = null;

  tab.pane.remove();
  try {
    tab.term.dispose();
  } catch {
    // xterm can throw when disposed during an active render; nothing to do.
  }

  if (wasActive) {
    const nextIndex = neighborIndexAfterClose(tabs.length, index);
    activeId = nextIndex === null ? null : (tabs[nextIndex]?.id ?? null);
  }

  renderTabs();
  syncPanes();

  if (wasActive) {
    const next = activeTab();
    if (next) {
      fitTab(next);
      if (!modalState) next.term.focus();
    }
  }
}

function closeTabNow(tab: Tab): void {
  const start = tab.startPromise;
  removeTabUi(tab);
  // If the session is still being created, wait for that IPC to land before
  // asking the backend to close it, otherwise the new PTY could be orphaned.
  void start
    .catch(() => {})
    .then(() => backend.closeSession(tab.id))
    .then(() => refreshSidebarAfterTab(tab))
    .catch((error: unknown) => {
      if (!quitting) showErrorModal("Incomplete cleanup", displayError(error));
    });
}

/** Reloads the sidebar data a tab may have changed (config, notes, history). */
function refreshSidebarAfterTab(tab: Tab): void {
  if (quitting) return;
  if (tab.kind === "hermes" || tab.resumeId !== null) {
    void sidebar.refreshConversations();
  }
  if (tab.fileKey?.startsWith("note:")) {
    void sidebar.refreshNotes();
  }
  if (tab.fileKey === "config") {
    void loadAppConfig();
  }
}

function openTab(kind: SessionKind, options: OpenTabOptions = {}): void {
  const container = options.container ?? null;
  const id = makeId();
  const title = options.title ?? defaultTabTitle(kind);
  const tab = createTab(id, kind, title, { ...options, container });

  stage.append(tab.pane);
  tabs.push(tab);
  const activate = options.activate !== false;
  if (activate) {
    if (search.isOpen) search.close(false);
    activeId = tab.id;
  }

  renderTabs();
  syncPanes();

  tab.term.open(tab.mount);
  if (tab.id === activeId) {
    fitTab(tab);
    tab.term.focus();
  }

  const initialCols = tab.term.cols;
  const initialRows = tab.term.rows;

  const start = (async () => {
    try {
      await backend.createSession({
        id,
        kind,
        container,
        ...(tab.command ? { command: tab.command } : {}),
        ...(tab.resumeId ? { resumeId: tab.resumeId } : {}),
        cols: initialCols,
        rows: initialRows,
      });
    } catch (error) {
      if (tab.disposed || quitting) return;
      removeTabUi(tab);
      void backend.closeSession(id).catch(() => {});
      showErrorModal("Could not open the session", displayError(error));
      return;
    }

    if (tab.disposed) return;
    tab.live = true;
    tab.liveAt = performance.now();

    // The window may have been resized while the backend was probing WSL or
    // Docker. The PTY was spawned with the initial size, so catch it up.
    if (tab.cols !== initialCols || tab.rows !== initialRows) {
      void backend.resizeSession(id, tab.cols, tab.rows).catch(() => {});
    }
    if (tab.id === activeId) tab.term.focus();
  })();

  tab.startPromise = start.catch(() => {});
}

/* -------------------------------------------------------------------------- */
/* Tab strip rendering                                                        */
/* -------------------------------------------------------------------------- */

function clearDragClasses(): void {
  for (const element of tabsEl.querySelectorAll(".dragging, .drag-before, .drag-after")) {
    element.classList.remove("dragging", "drag-before", "drag-after");
  }
}

function focusRenameInput(): void {
  requestAnimationFrame(() => {
    const input = tabsEl.querySelector<HTMLInputElement>(".tab-rename");
    if (input) {
      input.focus();
      input.select();
    }
  });
}

function startRename(id: string): void {
  const tab = findTab(id);
  if (!tab || modalState) return;
  closeMenu();
  renamingId = id;
  renderTabs();
  focusRenameInput();
}

function cancelRename(): void {
  if (renamingId === null) return;
  renamingId = null;
  renderTabs();
  focusActiveTerminal();
}

function commitRename(id: string, value: string): void {
  const tab = findTab(id);
  if (renamingId !== id) return;
  renamingId = null;
  if (tab) {
    if (value.trim().length === 0) {
      tab.customTitle = false;
      tab.title = defaultTabTitle(tab.activity);
    } else {
      tab.customTitle = true;
      tab.title = sanitizeTabTitle(value, tab.title);
    }
  }
  renderTabs();
  focusActiveTerminal();
}

function attachTabDrag(tabEl: HTMLDivElement, tabId: string): void {
  tabEl.addEventListener("dragstart", (event) => {
    const target = event.target;
    if (renamingId !== null || (target instanceof Element && target.closest(".tab-close"))) {
      event.preventDefault();
      return;
    }
    draggedId = tabId;
    dropTarget = null;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", tabId);
    }
    tabEl.classList.add("dragging");
  });

  tabEl.addEventListener("dragend", () => {
    draggedId = null;
    dropTarget = null;
    clearDragClasses();
  });

  tabEl.addEventListener("dragover", (event) => {
    if (!draggedId) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";

    for (const element of tabsEl.querySelectorAll<HTMLElement>(".tab")) {
      element.classList.remove("drag-before", "drag-after");
    }

    if (draggedId === tabId) {
      dropTarget = null;
      return;
    }

    const rect = tabEl.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    dropTarget = { id: tabId, after };
    tabEl.classList.add(after ? "drag-after" : "drag-before");
  });

  tabEl.addEventListener("drop", (event) => {
    event.preventDefault();
    const source = draggedId;
    const target = dropTarget;
    draggedId = null;
    dropTarget = null;
    clearDragClasses();
    if (!source || !target) return;

    const next = reorderTabs(tabs, source, target.id, target.after);
    if (next) {
      tabs.splice(0, tabs.length, ...next);
      renderTabs();
      focusActiveTerminal();
    }
  });
}

function renderTabs(): void {
  const fragment = document.createDocumentFragment();

  for (const tab of tabs) {
    const isActive = tab.id === activeId;
    const tabEl = document.createElement("div");
    tabEl.className = `tab${isActive ? " active" : ""}`;
    tabEl.dataset.tabId = tab.id;
    tabEl.setAttribute("role", "tab");
    tabEl.setAttribute("aria-selected", String(isActive));
    tabEl.title = tab.container ? `${tab.title} · ${tab.container}` : tab.title;
    tabEl.draggable = renamingId !== tab.id;

    if (renamingId === tab.id) {
      const input = document.createElement("input");
      input.className = "tab-rename";
      input.type = "text";
      input.maxLength = MAX_TAB_TITLE_LENGTH;
      input.value = tab.title;
      input.setAttribute("aria-label", "Rename tab");
      input.spellcheck = false;

      let finished = false;
      const commit = () => {
        if (finished) return;
        finished = true;
        commitRename(tab.id, input.value);
      };
      const cancel = () => {
        if (finished) return;
        finished = true;
        cancelRename();
      };

      input.addEventListener("keydown", (event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      });
      input.addEventListener("blur", commit);
      input.addEventListener("pointerdown", (event) => event.stopPropagation());
      input.addEventListener("click", (event) => event.stopPropagation());
      input.addEventListener("dblclick", (event) => event.stopPropagation());
      tabEl.append(input);
    } else {
      const logoSrc = logoForActivity(tab.activity);
      if (logoSrc) {
        const logoEl = document.createElement("img");
        logoEl.className = "tab-logo";
        logoEl.src = logoSrc;
        logoEl.alt = "";
        logoEl.draggable = false;
        tabEl.append(logoEl);
      }

      const titleEl = document.createElement("span");
      titleEl.className = "tab-title";
      titleEl.textContent = tab.title;

      const closeEl = document.createElement("button");
      closeEl.type = "button";
      closeEl.className = "tab-close";
      closeEl.tabIndex = -1;
      closeEl.title = "Close tab";
      closeEl.setAttribute("aria-label", `Close tab ${tab.title}`);
      closeEl.innerHTML =
        '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2L2 8"/></svg>';
      closeEl.addEventListener("click", (event) => {
        event.stopPropagation();
        requestCloseTab(tab.id);
      });
      closeEl.addEventListener("dblclick", (event) => event.stopPropagation());

      tabEl.append(titleEl, closeEl);
    }

    tabEl.addEventListener("click", (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".tab-close, .tab-rename")) return;
      if (renamingId !== null) return;
      activateTab(tab.id);
    });

    tabEl.addEventListener("auxclick", (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      requestCloseTab(tab.id);
    });

    tabEl.addEventListener("dblclick", (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".tab-close, .tab-rename")) return;
      event.preventDefault();
      startRename(tab.id);
    });

    attachTabDrag(tabEl, tab.id);
    fragment.append(tabEl);
  }

  tabsEl.replaceChildren(fragment);
  saveTabs();
}

/** Persists the open tabs (kind, title and launch data) across restarts. */
function saveTabs(): void {
  if (restoring) return;
  const saved: SavedTab[] = tabs.map((tab) => ({
    kind: tab.kind,
    container: tab.container,
    title: tab.title,
    customTitle: tab.customTitle,
    command: tab.command,
    resumeId: tab.resumeId,
    fileKey: tab.fileKey,
  }));
  try {
    localStorage.setItem(TABS_STORAGE_KEY, serializeSavedTabs(saved));
  } catch {
    // Storage can be unavailable (private mode / quota); persistence is best-effort.
  }
}

/* -------------------------------------------------------------------------- */
/* Launcher menu                                                              */
/* -------------------------------------------------------------------------- */

function positionMenu(): void {
  const anchor = launcherToggle.getBoundingClientRect();
  const width = launcherMenu.offsetWidth || 252;
  const height = launcherMenu.offsetHeight || 120;
  const maxLeft = Math.max(8, window.innerWidth - width - 8);
  const left = Math.min(Math.max(anchor.left, 8), maxLeft);
  let top = anchor.bottom + 4;
  if (top + height > window.innerHeight - 8) {
    top = Math.max(8, anchor.top - height - 4);
  }
  launcherMenu.style.left = `${Math.round(left)}px`;
  launcherMenu.style.top = `${Math.round(top)}px`;
}

function closeMenu(): void {
  if (!menuOpen) return;
  menuOpen = false;
  launcherMenu.hidden = true;
  launcherToggle.setAttribute("aria-expanded", "false");
}

function openMenu(): void {
  if (modalState || menuOpen) return;
  menuOpen = true;
  launcherMenu.hidden = false;
  launcherToggle.setAttribute("aria-expanded", "true");
  positionMenu();
}

function toggleMenu(): void {
  if (modalState) return;
  if (menuOpen) closeMenu();
  else openMenu();
}

function launchKind(kind: SessionKind): void {
  if (modalState || quitting) return;
  closeMenu();
  if (kind === "container") {
    void openContainerFlow();
  } else {
    openTab(kind);
  }
}

/* -------------------------------------------------------------------------- */
/* Modal dialogs                                                              */
/* -------------------------------------------------------------------------- */

function setInert(on: boolean): void {
  titlebar.inert = on;
  stage.inert = on;
  launcherMenu.inert = on;
  sidebar.setInert(on);
  searchElements.bar.inert = on;
  contextMenuEl.inert = on;
}

function closeModal(restoreFocus = true): void {
  modalToken += 1;
  modalState = null;
  modalRoot.classList.remove("open");
  modalRoot.setAttribute("aria-hidden", "true");
  modalRoot.replaceChildren();
  setInert(false);
  if (restoreFocus) focusActiveTerminal();
}

function makeButton(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

function renderModal(): void {
  const state = modalState;
  if (!state) return;

  const modal = document.createElement("div");
  modal.className = "modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");

  const title = document.createElement("h2");
  title.className = "modal-title";

  const message = document.createElement("p");
  message.className = "modal-message";

  const actions = document.createElement("div");
  actions.className = "modal-actions";

  let list: HTMLDivElement | null = null;
  let noteBody: HTMLDivElement | null = null;
  let initialFocus: HTMLElement | null = null;

  switch (state.type) {
    case "busy": {
      title.textContent = state.title;
      message.textContent = state.message;
      const cancel = makeButton("Cancel", "btn", () => closeModal());
      cancel.dataset.modalCancel = "true";
      initialFocus = cancel;
      actions.append(cancel);
      break;
    }

    case "error": {
      title.textContent = state.title;
      message.textContent = state.message;
      const close = makeButton("Close", "btn btn-primary", () => closeModal());
      initialFocus = close;
      actions.append(close);
      break;
    }

    case "container-picker": {
      title.textContent = "Choose a container";
      message.textContent =
        "Several running containers start with \"hermes-\". Choose the one to open:";
      list = document.createElement("div");
      list.className = "modal-list";
      for (const name of state.containers) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "modal-list-item";
        item.textContent = name;
        item.title = name;
        item.addEventListener("click", () => {
          closeModal(false);
          openTab("container", { container: name });
        });
        list.append(item);
      }
      initialFocus = list.querySelector<HTMLElement>(".modal-list-item");
      const cancel = makeButton("Cancel", "btn", () => closeModal());
      cancel.dataset.modalCancel = "true";
      actions.append(cancel);
      break;
    }

    case "note": {
      modal.classList.add("modal-note");
      const noteTitle = noteTitleFromContent(state.name, state.content);
      title.textContent = noteTitle;
      noteBody = document.createElement("div");
      noteBody.className = "markdown-body";
      noteBody.innerHTML = renderMarkdown(state.content);
      const edit = makeButton("Edit in vim", "btn", () => {
        closeModal(false);
        openNoteInVim({ name: state.name }, noteTitle);
      });
      const close = makeButton("Close", "btn btn-primary", () => closeModal());
      initialFocus = close;
      actions.append(edit, close);
      break;
    }
  }

  modal.setAttribute("aria-label", title.textContent || "Dialog");
  modal.append(title);
  if (noteBody) {
    modal.append(noteBody);
  } else {
    modal.append(message);
  }
  if (list) modal.append(list);
  modal.append(actions);
  modalRoot.replaceChildren(modal);

  const focusTarget =
    initialFocus ??
    modal.querySelector<HTMLElement>("[data-autofocus]") ??
    modal.querySelector<HTMLElement>("button");
  focusTarget?.focus();
}

function setModal(state: ModalState): void {
  if (menuOpen) closeMenu();
  if (search.isOpen) search.close(false);
  contextMenu.close();
  modalState = state;
  modalToken += 1;
  renderModal();
  modalRoot.classList.add("open");
  modalRoot.setAttribute("aria-hidden", "false");
  setInert(true);
}

function showErrorModal(title: string, message: string): void {
  setModal({ type: "error", title, message });
}

/** Stops every session and closes the window; no confirmation dialog. */
async function quitNow(): Promise<void> {
  if (quitting) return;
  quitting = true;

  try {
    // Let in-flight create_session calls land before closing everything, so
    // no PTY can be inserted into the backend after close_all_sessions ran.
    await Promise.allSettled(tabs.map((tab) => tab.startPromise));
    await backend.closeAllSessions();
    closingApproved = true;
    await backend.window.destroy();
  } catch (error) {
    quitting = false;
    closingApproved = false;
    showErrorModal(
      "Incomplete shutdown",
      `Not all sessions could be stopped.\n\n${displayError(error)}`,
    );
  }
}

function requestCloseApp(event: CloseRequestedEvent): void {
  if (closingApproved) return;
  // Without any session there is nothing to clean up.
  if (tabs.length === 0) return;

  event.preventDefault();
  if (quitting) return;
  closeMenu();
  void quitNow();
}

async function openContainerFlow(): Promise<void> {
  closeMenu();
  if (modalState || quitting) return;

  setModal({
    type: "busy",
    title: "Running containers",
    message: "Looking for running Docker containers…",
  });
  const token = modalToken;

  let containers: string[];
  try {
    containers = await backend.listContainers();
  } catch (error) {
    if (token !== modalToken) return;
    showErrorModal("Docker unavailable", displayError(error));
    return;
  }

  if (token !== modalToken) return;

  const names = Array.from(
    new Set(
      containers.filter(
        (name): name is string => typeof name === "string" && name.startsWith("hermes-"),
      ),
    ),
  ).sort();

  if (names.length === 0) {
    setModal({
      type: "error",
      title: "No running containers",
      message:
        "No running Docker container whose name starts with \"hermes-\" was found.\n\n" +
        "Start a hermes-… container and try again.",
    });
    return;
  }

  if (names.length === 1) {
    const only = names[0];
    if (!only) return;
    closeModal(false);
    openTab("container", { container: only });
    return;
  }

  setModal({ type: "container-picker", containers: names });
}

/* -------------------------------------------------------------------------- */
/* Session events                                                             */
/* -------------------------------------------------------------------------- */

function handleOutput(event: OutputEvent): void {
  const tab = findTab(event.id);
  if (!tab || tab.disposed) return;
  try {
    const bytes = decodeBase64(event.data);
    tab.loadingEl.hidden = true;
    tab.term.write(bytes);
  } catch (error) {
    console.error("Invalid terminal output", error);
  }
}

function handleExit(event: ExitEvent): void {
  const tab = findTab(event.id);
  if (!tab || tab.disposed || quitting) return;
  closeTabNow(tab);
  focusActiveTerminal();
}

function requestCloseTab(id: string): void {
  const tab = findTab(id);
  if (!tab || quitting) return;
  closeMenu();
  if (modalState) return;
  closeTabNow(tab);
  focusActiveTerminal();
}

/* -------------------------------------------------------------------------- */
/* Foreground activity (Bash <-> Hermes) and brand logo                       */
/* -------------------------------------------------------------------------- */

function applyActivity(tab: Tab, activity: "hermes" | "bash" | "container"): void {
  if (tab.disposed || tab.kind === "container" || !tabs.includes(tab)) return;
  if (tab.activity === activity) return;

  // A Hermes tab starts as Bash, runs the pre-typed `hermes` command, then
  // Hermes takes over. Ignore a brief "bash" reading right after launch so the
  // title and logo do not flicker before Hermes is in the foreground.
  if (
    tab.kind === "hermes" &&
    activity === "bash" &&
    tab.liveAt > 0 &&
    performance.now() - tab.liveAt < HERMES_START_GRACE_MS
  ) {
    return;
  }

  tab.activity = activity;
  if (!tab.customTitle) {
    tab.title = defaultTabTitle(activity);
  }
  if (renamingId === null) renderTabs();
  else saveTabs();
}

async function pollActivities(): Promise<void> {
  if (activityPollInFlight || quitting) return;
  const targets = tabs.filter((tab) => !tab.disposed && tab.kind !== "container");
  if (targets.length === 0) return;

  activityPollInFlight = true;
  try {
    await Promise.all(
      targets.map(async (tab) => {
        try {
          const activity = await backend.getSessionActivity(tab.id);
          if (activity === "hermes" || activity === "bash" || activity === "container") {
            applyActivity(tab, activity);
          }
        } catch {
          // Probing WSL can fail transiently (session closing, WSL busy);
          // keep the current title and try again on the next tick.
        }
      }),
    );
  } finally {
    activityPollInFlight = false;
  }
}

/* -------------------------------------------------------------------------- */
/* Keyboard shortcuts                                                         */
/* -------------------------------------------------------------------------- */

async function copySelection(tab: Tab): Promise<void> {
  const selection = tab.term.getSelection();
  if (!selection) return;
  try {
    await backend.writeClipboardText(selection);
  } catch (error) {
    if (!quitting) showErrorModal("Copy failed", displayError(error));
  }
}

async function pasteClipboard(tab: Tab): Promise<void> {
  try {
    const text = await backend.readClipboardText();
    if (!text || tab.disposed) return;
    const normalized = normalizePaste(text);
    if (!normalized) return;
    tab.term.paste(normalized);
    if (tab.id === activeId && !modalState) tab.term.focus();
  } catch (error) {
    if (!quitting) showErrorModal("Paste failed", displayError(error));
  }
}

/** Shortcuts that still work while a sidebar/search text input has focus. */
function isInputFriendlyShortcut(action: ShortcutAction): boolean {
  return (
    action.type === "launch" ||
    action.type === "close-tab" ||
    action.type === "next-tab" ||
    action.type === "prev-tab" ||
    action.type === "select-tab" ||
    action.type === "find" ||
    action.type === "toggle-sidebar"
  );
}

function executeShortcut(action: ShortcutAction, tab: Tab | undefined): void {
  switch (action.type) {
    case "close-menu":
      closeMenu();
      break;
    case "launch":
      launchKind(action.kind);
      break;
    case "close-tab":
      if (activeId) requestCloseTab(activeId);
      break;
    case "next-tab":
      nextTab(1);
      break;
    case "prev-tab":
      nextTab(-1);
      break;
    case "select-tab": {
      const targetTab = tabs[action.index];
      if (targetTab) activateTab(targetTab.id);
      break;
    }
    case "copy":
      if (tab) void copySelection(tab);
      break;
    case "paste":
      if (tab) void pasteClipboard(tab);
      break;
    case "find":
      openSearch();
      break;
    case "toggle-sidebar":
      toggleSidebar();
      break;
  }
}

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (renamingId !== null) return;

  const target = event.target;
  if (target instanceof HTMLInputElement) {
    // Text inputs keep their own editing keys (typing, Ctrl+C/V, Escape);
    // Ctrl+Shift application shortcuts (new tab, switch tab, find, sidebar)
    // still work, e.g. from the find bar.
    if (modalState) return;
    const inputAction = resolveShortcut(event, { menuOpen: false, hasSelection: false });
    if (!inputAction || !isInputFriendlyShortcut(inputAction)) return;
    event.preventDefault();
    event.stopPropagation();
    if (menuOpen) closeMenu();
    contextMenu.close();
    executeShortcut(inputAction, activeTab());
    return;
  }

  if (modalState) {
    if (event.code === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!quitting) closeModal();
      return;
    }
    if (event.code === "Tab") {
      // Keep keyboard focus inside the dialog (no focus trap previously).
      const focusables = Array.from(
        modalRoot.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && modalRoot.contains(active);
      if (!first || !last) return;
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    // Let keyboard activation reach buttons inside the dialog; everything
    // else is swallowed so the terminal behind the modal cannot receive it.
    if (target instanceof Element && target.closest("#modal-root")) return;
    event.preventDefault();
    event.stopPropagation();
    return;
  }

  // Native Enter/Space activation for a focused menu item.
  if (
    menuOpen &&
    target instanceof Element &&
    target.closest("#launcher-menu") &&
    (event.code === "Enter" || event.code === "Space")
  ) {
    return;
  }

  const tab = activeTab();
  const action = resolveShortcut(event, {
    menuOpen,
    hasSelection: tab?.term.hasSelection() ?? false,
  });

  if (!action) {
    if (menuOpen) closeMenu();
    return;
  }

  event.preventDefault();
  event.stopPropagation();

  if (
    event.repeat &&
    (action.type === "launch" ||
      action.type === "close-tab" ||
      action.type === "paste")
  ) {
    return;
  }

  if (menuOpen) closeMenu();
  contextMenu.close();
  executeShortcut(action, tab);
}

/* -------------------------------------------------------------------------- */
/* Window chrome                                                              */
/* -------------------------------------------------------------------------- */

async function updateMaximizeState(): Promise<void> {
  const check = ++maximizeCheck;
  try {
    const maximized = await backend.window.isMaximized();
    if (check !== maximizeCheck) return;
    btnMaximize.classList.toggle("is-maximized", maximized);
    const label = maximized ? "Restore" : "Maximize";
    btnMaximize.setAttribute("aria-label", label);
    btnMaximize.title = label;
  } catch {
    // The window state icon is cosmetic; never interrupt the user for it.
  }
}

async function toggleMaximizeFromUi(): Promise<void> {
  try {
    await backend.window.toggleMaximize();
    await updateMaximizeState();
    scheduleFit();
  } catch (error) {
    if (!quitting) showErrorModal("Window", displayError(error));
  }
}

function onTitlebarPointerDown(event: PointerEvent): void {
  if (event.button !== 0 || modalState) return;
  const target = event.target;
  if (target instanceof Element && target.closest("[data-no-drag]")) return;
  if (menuOpen) closeMenu();
  dragCandidate = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
  };
}

function onWindowPointerMove(event: PointerEvent): void {
  const candidate = dragCandidate;
  if (!candidate || candidate.pointerId !== event.pointerId) return;
  if ((event.buttons & 1) === 0) {
    dragCandidate = null;
    return;
  }
  if (Math.hypot(event.clientX - candidate.startX, event.clientY - candidate.startY) < 4) {
    return;
  }
  dragCandidate = null;
  // Wait for an actual movement before entering the OS move loop, so plain
  // clicks and double-clicks on the empty bar are not swallowed.
  void backend.window.startDragging().catch(() => {});
}

function onWindowPointerEnd(event: PointerEvent): void {
  if (dragCandidate && dragCandidate.pointerId === event.pointerId) {
    dragCandidate = null;
  }
}

function onTitlebarDoubleClick(event: MouseEvent): void {
  if (event.button !== 0 || modalState) return;
  const target = event.target;
  if (target instanceof Element && target.closest("[data-no-drag]")) return;
  event.preventDefault();
  dragCandidate = null;
  void toggleMaximizeFromUi();
}

function onGlobalPointerDown(event: PointerEvent): void {
  if (!menuOpen) return;
  const target = event.target;
  if (
    target instanceof Element &&
    (target.closest("#launcher-menu") || target.closest("#launcher-toggle"))
  ) {
    return;
  }
  closeMenu();
}

function onWindowResize(): void {
  if (menuOpen) closeMenu();
  scheduleFit();
}

function onWindowBlur(): void {
  dragCandidate = null;
  if (menuOpen) closeMenu();
}

/* -------------------------------------------------------------------------- */
/* Vim tabs, sidebar, config and search                                       */
/* -------------------------------------------------------------------------- */

/** Opens (or focuses) a Bash tab that runs `vim` on the given file. */
function openCommandTab(title: string, command: string, fileKey: string): void {
  if (modalState || quitting) return;
  const existing = tabs.find((tab) => tab.fileKey === fileKey);
  if (existing) {
    activateTab(existing.id);
    return;
  }
  openTab("bash", { title, customTitle: true, command, fileKey });
}

function openNoteInVim(note: NoteInfo, title = noteDisplayName(note)): void {
  openCommandTab(
    title,
    `vim "$HOME/.config/hermes-terminal/notes/${note.name}"`,
    `note:${note.name}`,
  );
}

function openConfigInVim(): void {
  openCommandTab("Config", 'vim "$HOME/.config/hermes-terminal/config.json"', "config");
}

function createSidebar(): void {
  sidebar = new SidebarController({
    openConfig: openConfigInVim,
    previewNote: (note, content) => setModal({ type: "note", name: note.name, content }),
    resumeConversation: (conversation) => {
      if (modalState || quitting) return;
      closeMenu();
      const title = conversation.title.trim();
      openTab("hermes", {
        title: title || "Hermes",
        customTitle: title.length > 0,
        resumeId: conversation.id,
      });
    },
    showError: (title, message) => showErrorModal(title, message),
    onToggle: (open) => {
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, open ? "1" : "0");
      } catch {
        // Persistence is best-effort.
      }
      scheduleFit();
    },
  });

  let open = true;
  try {
    open = localStorage.getItem(SIDEBAR_STORAGE_KEY) !== "0";
  } catch {
    open = true;
  }
  sidebar.setOpen(open, false);
}

function toggleSidebar(): void {
  if (modalState || quitting) return;
  sidebar.toggle();
}

async function loadAppConfig(): Promise<void> {
  lastConfigLoad = Date.now();
  try {
    appConfig = normalizeConfig(await backend.loadConfig());
    configError = null;
  } catch (error) {
    appConfig = DEFAULT_CONFIG;
    configError = displayError(error);
  }

  for (const tab of tabs) {
    if (tab.disposed) continue;
    if (tab.term.options.fontSize !== appConfig.fontSize) {
      tab.term.options.fontSize = appConfig.fontSize;
    }
    if (tab.term.options.scrollback !== appConfig.scrollback) {
      tab.term.options.scrollback = appConfig.scrollback;
    }
  }
  sidebar.setConfig(appConfig, configError);
  scheduleFit();

  // Mirror showReasoning into Hermes' own config (once per change).
  if (syncedReasoning !== appConfig.showReasoning) {
    const wanted = appConfig.showReasoning;
    syncedReasoning = wanted;
    void backend.syncReasoning(wanted).catch((error: unknown) => {
      syncedReasoning = null;
      console.warn("Could not sync Hermes display.show_reasoning:", error);
    });
  }
}

function openSearch(): void {
  if (modalState || quitting) return;
  const tab = activeTab();
  if (!tab || tab.disposed) return;
  if (menuOpen) closeMenu();
  contextMenu.close();
  search.open(tab.searchAddon);
}

function onWindowFocus(): void {
  if (quitting) return;
  window.clearTimeout(focusRefreshTimer);
  focusRefreshTimer = window.setTimeout(() => {
    if (quitting) return;
    if (Date.now() - lastConfigLoad >= CONFIG_RELOAD_INTERVAL_MS) {
      void loadAppConfig();
    }
    if (sidebar.isOpen) {
      void sidebar.refreshConversations();
      void sidebar.refreshNotes();
    }
  }, FOCUS_REFRESH_DELAY_MS);
}

/* -------------------------------------------------------------------------- */
/* Initialisation                                                             */
/* -------------------------------------------------------------------------- */

function openTerminalContextMenu(event: MouseEvent): void {
  event.preventDefault();
  if (modalState || quitting) return;
  const target = event.target;
  if (!(target instanceof Element) || !target.closest(".terminal-pane.active .terminal-mount")) {
    return;
  }
  const tab = activeTab();
  if (!tab || tab.disposed) return;

  contextMenu.openAt(event.clientX, event.clientY, [
    { label: "Copy", disabled: !tab.term.hasSelection(), run: () => void copySelection(tab) },
    { label: "Paste", run: () => void pasteClipboard(tab) },
    { label: "Select All", run: () => tab.term.selectAll() },
    { label: "Find…", run: () => openSearch() },
  ]);
}

function bindStaticUi(): void {
  // "+" opens a default terminal (Bash) directly; the three-bar button opens
  // the menu to pick Hermes, Bash or Container.
  newTabButton.addEventListener("click", () => {
    if (modalState) return;
    launchKind("bash");
  });

  launcherToggle.addEventListener("click", () => {
    if (modalState) return;
    toggleMenu();
  });

  mustElement<HTMLButtonElement>("sidebar-toggle").addEventListener("click", () => {
    if (modalState) return;
    toggleSidebar();
  });

  for (const button of launcherMenu.querySelectorAll<HTMLButtonElement>(".menu-item")) {
    button.addEventListener("click", () => {
      const kind = button.dataset.kind;
      if (!isSessionKind(kind)) return;
      launchKind(kind);
    });
  }

  btnMinimize.addEventListener("click", () => {
    void backend.window.minimize().catch((error: unknown) => {
      if (!quitting) showErrorModal("Window", displayError(error));
    });
  });

  btnMaximize.addEventListener("click", () => {
    void toggleMaximizeFromUi();
  });

  btnClose.addEventListener("click", () => {
    void backend.window.close().catch((error: unknown) => {
      if (!quitting) showErrorModal("Close failed", displayError(error));
    });
  });

  titlebar.addEventListener("pointerdown", onTitlebarPointerDown);
  titlebar.addEventListener("dblclick", onTitlebarDoubleClick);

  modalRoot.addEventListener("pointerdown", (event) => {
    if (event.target === modalRoot && modalState && !quitting) closeModal();
  });
  // Notes may contain links: never navigate the WebView away from the app.
  modalRoot.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a")) event.preventDefault();
  });

  window.addEventListener("pointerdown", onGlobalPointerDown, true);
  window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
  window.addEventListener("pointerup", onWindowPointerEnd);
  window.addEventListener("pointercancel", onWindowPointerEnd);
  window.addEventListener("keydown", handleGlobalKeyDown, true);
  window.addEventListener("resize", onWindowResize);
  window.addEventListener("blur", onWindowBlur);
  window.addEventListener("focus", onWindowFocus);
  window.addEventListener("contextmenu", openTerminalContextMenu);
  document.addEventListener("dragover", (event) => event.preventDefault());
  document.addEventListener("drop", (event) => event.preventDefault());
  new ResizeObserver(() => scheduleFit()).observe(stage);
}

async function init(): Promise<void> {
  bindStaticUi();
  createSidebar();
  contextMenu = createContextMenu(contextMenuEl);
  search = new SearchController(searchElements, () => focusActiveTerminal());

  await Promise.all([
    backend.onOutput(handleOutput),
    backend.onExit(handleExit),
    backend.window.onCloseRequested(requestCloseApp),
    backend.window.onResized(() => {
      void updateMaximizeState();
      scheduleFit();
    }),
  ]);

  await updateMaximizeState();
  await loadAppConfig();

  let savedTabs: SavedTab[] = [];
  try {
    savedTabs = parseSavedTabs(localStorage.getItem(TABS_STORAGE_KEY));
  } catch {
    savedTabs = [];
  }

  if (savedTabs.length > 0) {
    restoring = true;
    for (const saved of savedTabs) {
      openTab(saved.kind, {
        container: saved.container,
        title: saved.title,
        customTitle: saved.customTitle,
        command: saved.command,
        resumeId: saved.resumeId,
        fileKey: saved.fileKey,
        activate: false,
      });
    }
    restoring = false;
    const target = tabs[tabs.length - 1];
    if (target) activateTab(target.id);
    else saveTabs();
  } else {
    // Start in a Bash session instead of an empty window.
    openTab("bash");
  }

  void sidebar.refreshNotes();
  void sidebar.refreshConversations();

  if (!activityTimer) {
    activityTimer = window.setInterval(() => void pollActivities(), ACTIVITY_POLL_MS);
  }
}

async function bootstrap(): Promise<void> {
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("e2e")) {
    const { installE2eHarness } = await import("./e2e-harness");
    installE2eHarness();
  }

  try {
    await init();
  } catch (error) {
    console.error(error);
    showErrorModal("Initialization failed", displayError(error));
  }
}

void bootstrap();
