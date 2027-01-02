import { expect, type Page } from "@playwright/test";

export type Kind = "hermes" | "bash" | "container";

export interface HarnessState {
  containers: string[];
  listContainersError: string | null;
  listContainersDelayMs: number;
  createErrorByKind: Partial<Record<Kind, string>>;
  closeAllDelayMs: number;
  closeSessionDelayMs: number;
  createDelayMs: number;
  clipboardText: string;
  maximized: boolean;
  destroyed: boolean;
  minimized: number;
  dragCalls: number;
  created: Array<{
    id: string;
    kind: Kind;
    container: string | null;
    command?: string | null;
    resumeId?: string | null;
    cols: number;
    rows: number;
  }>;
  writes: Array<{ id: string; data: string }>;
  resizes: Array<{ id: string; cols: number; rows: number }>;
  closed: string[];
  closeAllCalls: number;
  foregroundBySession: Record<string, "hermes" | "bash" | "container" | "other" | null>;
  config: {
    fontSize: number;
    scrollback: number;
    maxConversations: number;
    showReasoning: boolean;
  };
  configError: string | null;
  syncReasoningCalls: boolean[];
  notes: Array<{ name: string }>;
  noteContents: Record<string, string>;
  createNoteError: string | null;
  conversations: Array<{
    id: string;
    title: string;
    source: string;
    lastActive: number;
    messageCount: number;
  }>;
  listConversationsError: string | null;
  conversationLimits: number[];
}

export interface KeyInit {
  key: string;
  code: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

export async function gotoApp(page: Page): Promise<void> {
  await page.goto("/?e2e=1");
  await page.waitForFunction(() => Boolean((window as unknown as { __E2E__?: unknown }).__E2E__));
  await expect(page.locator("#titlebar")).toBeVisible();
  // Let init() finish registering listeners and painting the empty tab strip.
  await page.waitForTimeout(80);
}

export async function getState(page: Page): Promise<HarnessState> {
  return page.evaluate(() => {
    const api = (window as unknown as { __E2E__: { state: HarnessState } }).__E2E__;
    return JSON.parse(JSON.stringify(api.state)) as HarnessState;
  });
}

export async function patchState(page: Page, patch: Partial<HarnessState>): Promise<void> {
  await page.evaluate((changes) => {
    const api = (window as unknown as { __E2E__: { state: HarnessState } }).__E2E__;
    Object.assign(api.state, changes);
  }, patch);
}

export async function emitOutput(page: Page, id: string, text: string): Promise<void> {
  await page.evaluate(
    async ({ sessionId, value }) => {
      const api = (window as unknown as {
        __E2E__: { emitOutput: (sessionId: string, value: string) => Promise<void> };
      }).__E2E__;
      await api.emitOutput(sessionId, value);
    },
    { sessionId: id, value: text },
  );
}

export async function exitSession(page: Page, id: string): Promise<void> {
  await page.evaluate(
    async (sessionId) => {
      const api = (window as unknown as {
        __E2E__: { exitSession: (sessionId: string) => Promise<void> };
      }).__E2E__;
      await api.exitSession(sessionId);
    },
    id,
  );
}

/**
 * Dispatches a keydown/keyup pair on the focused element. This lets tests
 * describe AZERTY physical codes (Digit1 with key "&") exactly, independent
 * of Playwright's US keyboard mapping.
 */
export async function pressKey(page: Page, init: KeyInit): Promise<void> {
  await page.evaluate((eventInit) => {
    const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
    target.dispatchEvent(new KeyboardEvent("keydown", { ...eventInit, bubbles: true, cancelable: true }));
    // Like a real browser: keyup goes to whatever holds focus after keydown.
    const upTarget = document.activeElement instanceof HTMLElement ? document.activeElement : target;
    upTarget.dispatchEvent(new KeyboardEvent("keyup", { ...eventInit, bubbles: true, cancelable: true }));
  }, init);
}

export async function ctrlShift(page: Page, code: string, key: string): Promise<void> {
  await pressKey(page, { key, code, ctrlKey: true, shiftKey: true });
}

export async function openKind(page: Page, kind: Kind): Promise<void> {
  if (kind === "hermes") await ctrlShift(page, "Digit1", "1");
  else if (kind === "bash") await ctrlShift(page, "Digit2", "2");
  else await ctrlShift(page, "Digit3", "3");
}

export function tabTitles(page: Page) {
  return page.locator("#tabs .tab .tab-title");
}

export async function expectTitles(page: Page, titles: string[]): Promise<void> {
  await expect(tabTitles(page)).toHaveCount(titles.length);
  if (titles.length > 0) {
    await expect(tabTitles(page)).toHaveText(titles);
  }
}

export async function activeTabTitle(page: Page): Promise<string> {
  const active = page.locator("#tabs .tab.active .tab-title");
  await expect(active).toHaveCount(1);
  return (await active.innerText()).trim();
}

export async function openBashAndWait(page: Page): Promise<string> {
  await openKind(page, "bash");
  await expect(page.locator("#tabs .tab")).toHaveCount(1);
  await expect(page.locator(".terminal-pane.active .terminal-loading")).toBeHidden();
  const state = await getState(page);
  const created = state.created.at(-1);
  if (!created) throw new Error("No session was created");
  return created.id;
}

/**
 * Closes the Bash tab opened automatically at startup through the natural
 * exit event, then clears the recorded harness arrays so tests can start from
 * a truly empty window (for the empty-state / close-without-session flows).
 */
export async function gotoEmptyApp(page: Page): Promise<void> {
  await gotoApp(page);
  await expect(page.locator("#tabs .tab")).toHaveCount(1);
  const state = await getState(page);
  const initial = state.created[0];
  if (!initial) throw new Error("Startup Bash session is missing");
  await exitSession(page, initial.id);
  await expect(page.locator("#tabs .tab")).toHaveCount(0);
  await expect.poll(async () => (await getState(page)).closed).toContain(initial.id);
  await patchState(page, {
    created: [],
    writes: [],
    resizes: [],
    closed: [],
    foregroundBySession: {},
  });
}
