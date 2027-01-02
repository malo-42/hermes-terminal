import { expect, test } from "@playwright/test";
import {
  ctrlShift,
  emitOutput,
  expectTitles,
  getState,
  gotoApp,
  patchState,
} from "./helpers";

test("sidebar shows notes, config and conversations; toggle button, shortcut and persistence", async ({ page }) => {
  await gotoApp(page);

  const sidebar = page.locator("#sidebar");
  const toggle = page.locator("#sidebar-toggle");
  await expect(sidebar).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  // Section order: Notes, Config, Conversations.
  const headings = page.locator("#sidebar .sidebar-heading > span");
  await expect(headings).toHaveText(["Notes", "Config", "Conversations"]);

  // Square, dark styling matching the app (no rounded corners).
  const style = await page.evaluate(() => {
    const aside = getComputedStyle(document.querySelector("#sidebar")!);
    const item = getComputedStyle(document.querySelector("#config-file")!);
    const heading = getComputedStyle(document.querySelector(".sidebar-heading")!);
    return {
      width: aside.width,
      background: aside.backgroundColor,
      borderRight: aside.borderRightWidth,
      itemRadius: item.borderRadius,
      headingTransform: heading.textTransform,
      headingColor: heading.color,
    };
  });
  expect(style.width).toBe("252px");
  expect(style.background).toBe("rgb(13, 13, 13)");
  expect(style.borderRight).toBe("1px");
  expect(style.itemRadius).toBe("0px");
  expect(style.headingTransform).toBe("uppercase");

  // The terminal stage shares the row with the sidebar and leaves it room.
  const boxes = await page.evaluate(() => ({
    sidebar: document.querySelector("#sidebar")!.getBoundingClientRect().toJSON(),
    stage: document.querySelector("#stage")!.getBoundingClientRect().toJSON(),
  }));
  expect(boxes.stage.left).toBeGreaterThanOrEqual(boxes.sidebar.right - 1);

  // Toggle with the title-bar button, then with Ctrl+Shift+B.
  await toggle.click();
  await expect(sidebar).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await ctrlShift(page, "KeyB", "B");
  await expect(sidebar).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  // Closing the sidebar survives a reload.
  await toggle.click();
  await expect(sidebar).toBeHidden();
  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { __E2E__?: unknown }).__E2E__));
  await expect(page.locator("#sidebar")).toBeHidden();
  await expect(page.locator("#sidebar-toggle")).toHaveAttribute("aria-expanded", "false");
});

test("config file is applied live: font size, scrollback, conversation limit and reasoning", async ({ page }) => {
  await gotoApp(page);
  await expect.poll(async () => (await getState(page)).syncReasoningCalls).toEqual([false]);

  // Config tab opens vim on config.json and is reused when clicked again.
  await page.locator("#config-file").click();
  await expectTitles(page, ["Bash", "Config"]);
  let state = await getState(page);
  expect(state.created.at(-1)).toMatchObject({
    kind: "bash",
    command: 'vim "$HOME/.config/hermes-terminal/config.json"',
  });
  await page.locator("#config-file").click();
  await expect(page.locator("#tabs .tab")).toHaveCount(2);

  // Simulate editing config.json in vim and returning to the app.
  await patchState(page, {
    config: { fontSize: 20, scrollback: 5000, maxConversations: 3, showReasoning: true },
    conversations: Array.from({ length: 5 }, (_, i) => ({
      id: `conv-${i}`,
      title: `Conversation ${i}`,
      source: "cli",
      lastActive: 1_700_000_000 - i * 60,
      messageCount: 4,
    })),
  });
  await page.waitForTimeout(900); // respect the config reload throttle
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await expect.poll(async () => (await getState(page)).syncReasoningCalls).toEqual([false, true]);
  await expect(page.locator("#conversations-list .sidebar-item")).toHaveCount(3);
  await expect(page.locator("#conversations-list .sidebar-item-label")).toHaveText([
    "Conversation 0",
    "Conversation 1",
    "Conversation 2",
  ]);
  state = await getState(page);
  expect(state.conversationLimits.at(-1)).toBe(3);

  const fontSize = await page.evaluate(
    () => getComputedStyle(document.querySelector(".terminal-pane.active .xterm-rows")!).fontSize,
  );
  expect(fontSize).toBe("20px");

  // Turning reasoning back off calls Hermes again.
  await patchState(page, { config: { ...(await getState(page)).config, showReasoning: false } });
  await page.waitForTimeout(900);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(async () => (await getState(page)).syncReasoningCalls).toEqual([false, true, false]);
});

test("invalid config falls back to defaults and shows the error in the sidebar", async ({ page }) => {
  await gotoApp(page);
  await patchState(page, { configError: "config.json is not valid JSON: expected value" });
  await page.waitForTimeout(900);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await expect(page.locator("#config-error")).toBeVisible();
  await expect(page.locator("#config-error")).toContainText("not valid JSON");
  const fontSize = await page.evaluate(
    () => getComputedStyle(document.querySelector(".terminal-pane.active .xterm-rows")!).fontSize,
  );
  expect(fontSize).toBe("15px");
});

test("notes: create, preview Markdown safely, edit in vim, and report creation errors", async ({ page }) => {
  await gotoApp(page);

  // Create a note from the Notes section header.
  await page.locator("#new-note").click();
  await expect(page.locator("#new-note-form")).toBeVisible();
  await page.locator("#new-note-input").fill("Plan Q2");
  await page.locator("#new-note-form button[type=submit]").click();

  // Preview modal opens with the rendered note.
  await expect(page.locator("#modal-root")).toHaveClass(/open/);
  await expect(page.locator(".modal-note .modal-title")).toHaveText("Plan Q2");
  await expect(page.locator(".markdown-body h1")).toHaveText("Plan Q2");
  await expect(page.locator("#notes-list .sidebar-item-label")).toHaveText(["plan-q2"]);
  let state = await getState(page);
  expect(state.notes.map((note) => note.name)).toEqual(["plan-q2.md"]);

  // "Edit in vim" opens a Bash tab pre-typed with vim on that note.
  await page.locator(".modal-note .btn", { hasText: "Edit in vim" }).click();
  await expect(page.locator("#modal-root")).not.toHaveClass(/open/);
  await expectTitles(page, ["Bash", "Plan Q2"]);
  state = await getState(page);
  expect(state.created.at(-1)).toMatchObject({
    kind: "bash",
    command: 'vim "$HOME/.config/hermes-terminal/notes/plan-q2.md"',
  });

  // Existing Markdown is rendered and raw HTML stays text.
  await patchState(page, {
    notes: [{ name: "ideas.md" }, { name: "plan-q2.md" }],
    noteContents: {
      "ideas.md": "# Ideas\n\n**bold** and `code`\n\n<script>alert(1)</script>\n",
      "plan-q2.md": "# Plan Q2\n\n",
    },
  });
  // Re-open the sidebar refresh path.
  await page.locator("#sidebar-toggle").click();
  await page.locator("#sidebar-toggle").click();
  await expect(page.locator("#notes-list .sidebar-item-label")).toHaveText(["ideas", "plan-q2"]);
  await page.locator('#notes-list .sidebar-item[data-note="ideas.md"]').click();
  await expect(page.locator(".modal-note .modal-title")).toHaveText("Ideas");
  await expect(page.locator(".markdown-body strong")).toHaveText("bold");
  await expect(page.locator(".markdown-body code")).toHaveText("code");
  await expect(page.locator(".markdown-body script")).toHaveCount(0);
  await expect(page.locator(".markdown-body")).toContainText("<script>alert(1)</script>");

  // Focus trap: Tab cycles inside the dialog (Close -> Edit in vim -> Close).
  const focusOrder: string[] = [];
  await page.keyboard.press("Tab");
  focusOrder.push(await page.evaluate(() => document.activeElement?.textContent ?? ""));
  await page.keyboard.press("Tab");
  focusOrder.push(await page.evaluate(() => document.activeElement?.textContent ?? ""));
  await page.keyboard.press("Shift+Tab");
  focusOrder.push(await page.evaluate(() => document.activeElement?.textContent ?? ""));
  expect(focusOrder).toEqual(["Edit in vim", "Close", "Edit in vim"]);

  await page.keyboard.press("Escape");
  await expect(page.locator("#modal-root")).not.toHaveClass(/open/);

  // Empty name and backend failure are shown inline, form stays open.
  await page.locator("#new-note").click();
  await page.locator("#new-note-form button[type=submit]").click();
  await expect(page.locator("#new-note-error")).toHaveText("Note name is required.");
  await patchState(page, { createNoteError: "Could not create the note: disk full" });
  await page.locator("#new-note-input").fill("Big plan");
  await page.locator("#new-note-form button[type=submit]").click();
  await expect(page.locator("#new-note-error")).toHaveText("Could not create the note: disk full");
  await expect(page.locator("#new-note-form")).toBeVisible();
  await page.locator("#cancel-note").click();
  await expect(page.locator("#new-note-form")).toBeHidden();
});

test("conversations resume in a Hermes tab, even while a container tab is active", async ({ page }) => {
  await gotoApp(page);
  await patchState(page, {
    containers: ["hermes-web-1"],
    conversations: [
      { id: "20260102_101010_abcd", title: "Plan Q2", source: "cli", lastActive: 1_767_320_000, messageCount: 12 },
      { id: "20260101_090000_efgh", title: "   ", source: "cli", lastActive: 0, messageCount: 1 },
    ],
  });
  await page.locator("#refresh-conversations").click();
  await expect(page.locator("#conversations-list .sidebar-item")).toHaveCount(2);
  await expect(page.locator("#conversations-list .sidebar-item-label")).toHaveText([
    "Plan Q2",
    "Untitled conversation",
  ]);

  // Open a container tab, then resume from the sidebar (accessible from any tab).
  await ctrlShift(page, "Digit3", "3");
  await expectTitles(page, ["Bash", "Hermes Container"]);
  await page.locator('#conversations-list .sidebar-item[data-conversation="20260102_101010_abcd"]').click();

  await expectTitles(page, ["Bash", "Hermes Container", "Plan Q2"]);
  const state = await getState(page);
  expect(state.created.at(-1)).toMatchObject({
    kind: "hermes",
    resumeId: "20260102_101010_abcd",
    container: null,
  });
  await expect(page.locator("#tabs .tab.active .tab-title")).toHaveText("Plan Q2");
});

test("conversation list errors are shown without breaking the sidebar", async ({ page }) => {
  await gotoApp(page);
  await patchState(page, { listConversationsError: "Could not list Hermes conversations: python3 missing" });
  await page.locator("#refresh-conversations").click();
  await expect(page.locator("#conversations-list .sidebar-error")).toContainText("python3 missing");
  await expect(page.locator("#conversations-list .sidebar-empty")).toContainText("could not be loaded");
});

test("open tabs are restored on reload with their titles and launch data", async ({ page }) => {
  await gotoApp(page);
  await ctrlShift(page, "Digit1", "1");
  await page.locator("#config-file").click();
  await expectTitles(page, ["Bash", "Hermes", "Config"]);

  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { __E2E__?: unknown }).__E2E__));
  await expectTitles(page, ["Bash", "Hermes", "Config"]);
  await expect(page.locator("#tabs .tab.active .tab-title")).toHaveText("Config");

  const state = await getState(page);
  expect(state.created).toHaveLength(3);
  expect(state.created.map((request) => request.kind)).toEqual(["bash", "hermes", "bash"]);
  expect(state.created[2]).toMatchObject({
    command: 'vim "$HOME/.config/hermes-terminal/config.json"',
  });

  // Resumed conversation tabs keep their resume id after a reload.
  await patchState(page, {
    conversations: [
      { id: "20260102_101010_abcd", title: "Plan Q2", source: "cli", lastActive: 1_767_320_000, messageCount: 12 },
    ],
  });
  await page.locator("#refresh-conversations").click();
  await page.locator('#conversations-list .sidebar-item[data-conversation="20260102_101010_abcd"]').click();
  await expectTitles(page, ["Bash", "Hermes", "Config", "Plan Q2"]);

  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { __E2E__?: unknown }).__E2E__));
  await expectTitles(page, ["Bash", "Hermes", "Config", "Plan Q2"]);
  const restored = await getState(page);
  expect(restored.created.at(-1)).toMatchObject({
    kind: "hermes",
    resumeId: "20260102_101010_abcd",
  });
});

test("terminal search: Ctrl+Shift+F, matches, navigation, Escape and count", async ({ page }) => {
  await gotoApp(page);
  const state = await getState(page);
  const id = state.created[0]!.id;
  await emitOutput(page, id, "alpha needle beta\r\nnone here\r\nneedle again needle\r\n");

  await ctrlShift(page, "KeyF", "F");
  await expect(page.locator("#search-bar")).toBeVisible();
  const input = page.locator("#search-input");
  await expect(input).toBeFocused();
  await page.keyboard.type("needle");
  await expect(page.locator("#search-count")).toHaveText(/^[1-3]\/3$/);

  const before = await page.locator("#search-count").innerText();
  await page.keyboard.press("Enter");
  await expect(page.locator("#search-count")).not.toHaveText(before);
  await page.keyboard.press("Shift+Enter");
  await expect(page.locator("#search-count")).toHaveText(before);

  await page.keyboard.type("zzz");
  await expect(page.locator("#search-count")).toHaveText("0/0");
  await page.keyboard.press("Escape");
  await expect(page.locator("#search-bar")).toBeHidden();
  await expect(page.locator(".terminal-pane.active .xterm-helper-textarea")).toBeFocused();

  // Switching tabs closes an open search bar.
  await ctrlShift(page, "KeyF", "F");
  await expect(page.locator("#search-bar")).toBeVisible();
  await ctrlShift(page, "Digit2", "2");
  await expect(page.locator("#search-bar")).toBeHidden();
});

test("right-click context menu: copy/paste/select all/find and Escape", async ({ page }) => {
  await gotoApp(page);
  const state = await getState(page);
  const id = state.created[0]!.id;
  await emitOutput(page, id, "hello context menu\r\n");

  const terminal = page.locator(".terminal-pane.active .xterm-screen");
  await terminal.click({ button: "right" });
  const menu = page.locator("#context-menu");
  await expect(menu).toBeVisible();
  await expect(menu.locator(".menu-item")).toHaveText(["Copy", "Paste", "Select All", "Find…"]);
  await expect(menu.locator(".menu-item", { hasText: "Copy" })).toBeDisabled();

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // Select All enables Copy; Copy writes the selection to the clipboard.
  await terminal.click({ button: "right" });
  await menu.locator(".menu-item", { hasText: "Select All" }).click();
  await expect(menu).toBeHidden();
  await terminal.click({ button: "right" });
  await expect(menu.locator(".menu-item", { hasText: "Copy" })).toBeEnabled();
  await menu.locator(".menu-item", { hasText: "Copy" }).click();
  let updated = await getState(page);
  expect(updated.clipboardText).toContain("hello context menu");

  // Paste sends the clipboard content to the session.
  await patchState(page, { clipboardText: "pasted line\n" });
  await terminal.click({ button: "right" });
  await menu.locator(".menu-item", { hasText: "Paste" }).click();
  await expect.poll(async () => (await getState(page)).writes.length).toBeGreaterThan(0);
  updated = await getState(page);
  expect(updated.writes.at(-1)?.id).toBe(id);
  expect(updated.writes.at(-1)?.data).toContain("pasted line");

  // "Find…" opens the search bar.
  await terminal.click({ button: "right" });
  await menu.locator(".menu-item", { hasText: "Find…" }).click();
  await expect(page.locator("#search-bar")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#search-bar")).toBeHidden();

  // Right-clicking the sidebar never opens the terminal menu.
  await page.locator("#sidebar").click({ button: "right", position: { x: 40, y: 200 } });
  await expect(menu).toBeHidden();
});
