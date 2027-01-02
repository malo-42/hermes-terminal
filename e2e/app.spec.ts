import { expect, test } from "@playwright/test";
import {
  activeTabTitle,
  ctrlShift,
  emitOutput,
  exitSession,
  expectTitles,
  getState,
  gotoApp,
  gotoEmptyApp,
  openBashAndWait,
  patchState,
  pressKey,
} from "./helpers";

test("on launch, a Bash tab opens automatically; closing with no session asks for nothing", async ({ page }) => {
  await gotoApp(page);

  await expectTitles(page, ["Bash"]);
  await expect(page.locator(".terminal-pane.active .terminal-loading")).toBeHidden();
  await expect(page.locator(".tab-logo")).toHaveCount(1);
  await expect(page.locator(".tab-logo")).toHaveAttribute("src", /logo-bash/);
  await expect(page.locator("#launcher-menu")).toBeHidden();
  await expect(page.locator("#modal-root")).not.toHaveClass(/open/);

  const styles = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const plus = getComputedStyle(document.querySelector("#new-tab")!);
    const toggle = getComputedStyle(document.querySelector("#launcher-toggle")!);
    const tab = getComputedStyle(document.querySelector("#tabs .tab")!);
    const titlebar = document.querySelector("#titlebar")!.getBoundingClientRect();
    return {
      background: body.backgroundColor,
      color: body.color,
      font: body.fontFamily,
      fontSize: body.fontSize,
      tabFontSize: tab.fontSize,
      accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
      plusColor: plus.color,
      plusWidth: plus.width,
      toggleColor: toggle.color,
      toggleWidth: toggle.width,
      titlebarHeight: titlebar.height,
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    };
  });

  expect(styles.background).toBe("rgb(11, 11, 11)");
  expect(styles.color).toBe("rgb(255, 255, 255)");
  expect(styles.font).toContain("Cascadia Mono");
  expect(styles.font).toContain("Consolas");
  expect(styles.fontSize).toBe("14px");
  expect(styles.tabFontSize).toBe("14px");
  expect(styles.accent.toLowerCase()).toBe("#ffaf00");
  expect(styles.plusColor).toBe("rgb(255, 175, 0)");
  expect(styles.plusWidth).toBe("32px");
  expect(styles.toggleColor).toBe("rgb(154, 154, 154)");
  expect(styles.toggleWidth).toBe("26px");
  expect(styles.titlebarHeight).toBe(40);
  expect(styles.scrollHeight).toBe(styles.innerHeight);

  let state = await getState(page);
  expect(state.created).toHaveLength(1);
  expect(state.created[0]).toMatchObject({ kind: "bash", container: null });
  const initial = state.created[0]!;

  // Natural exit leaves the empty stage; closing the window then needs no
  // confirmation because no session remains.
  await exitSession(page, initial.id);
  await expectTitles(page, []);
  await expect(page.locator("#stage > *")).toHaveCount(0);
  await expect.poll(async () => (await getState(page)).closed).toContain(initial.id);

  await page.locator("#btn-close").click();
  await expect.poll(async () => (await getState(page)).destroyed).toBe(true);
  await expect(page.locator("#modal-root")).not.toHaveClass(/open/);
});

test("hamburger menu, + button and shortcuts: entries, physical AZERTY digits, direct terminals", async ({ page }) => {
  await gotoEmptyApp(page);
  const menu = page.locator("#launcher-menu");
  const toggle = page.locator("#launcher-toggle");

  // The three-bar dropdown opens the tab-type menu.
  await toggle.click();
  await expect(menu).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  const labels = await page.locator(".menu-item .menu-label").allInnerTexts();
  const shortcuts = await page.locator(".menu-item .menu-shortcut").allInnerTexts();
  expect(labels).toEqual(["Hermes", "Bash", "Container"]);
  expect(shortcuts).toEqual(["Ctrl+Shift+1", "Ctrl+Shift+2", "Ctrl+Shift+3"]);

  const toggleBox = await toggle.boundingBox();
  const menuBox = await menu.boundingBox();
  expect(toggleBox).not.toBeNull();
  expect(menuBox).not.toBeNull();
  expect(menuBox!.y).toBeGreaterThanOrEqual(toggleBox!.y + toggleBox!.height);

  await pressKey(page, { key: "Escape", code: "Escape" });
  await expect(menu).toBeHidden();

  // Re-open, then the physical Digit2 key (labelled "é" unshifted on AZERTY)
  // must start Bash.
  await toggle.click();
  await expect(menu).toBeVisible();
  await pressKey(page, { key: "é", code: "Digit2" });

  await expectTitles(page, ["Bash"]);
  await expect(menu).toBeHidden();
  await expect(page.locator("#tabs .tab.active")).toContainText("Bash");
  await expect(page.locator(".terminal-pane.active .terminal-loading")).toBeHidden();

  let state = await getState(page);
  expect(state.created).toHaveLength(1);
  expect(state.created[0]).toMatchObject({ kind: "bash", container: null });
  expect(state.created[0]!.cols).toBeGreaterThan(40);
  expect(state.created[0]!.rows).toBeGreaterThan(10);

  // Opening the menu again and clicking an entry also works.
  await toggle.click();
  await page.locator('.menu-item[data-kind="hermes"]').click();
  await expectTitles(page, ["Bash", "Hermes"]);
  await expect(page.locator("#tabs .tab.active")).toContainText("Hermes");
  state = await getState(page);
  expect(state.created.at(-1)).toMatchObject({ kind: "hermes", container: null });

  // "+" opens a default terminal directly, without showing the menu.
  await page.locator("#new-tab").click();
  await expect(menu).toBeHidden();
  await expectTitles(page, ["Bash", "Hermes", "Bash"]);
  state = await getState(page);
  expect(state.created.at(-1)).toMatchObject({ kind: "bash", container: null });

  // Ctrl+Shift+T does the same as "+".
  await pressKey(page, { key: "T", code: "KeyT", ctrlKey: true, shiftKey: true });
  await expect(menu).toBeHidden();
  await expectTitles(page, ["Bash", "Hermes", "Bash", "Bash"]);
  state = await getState(page);
  expect(state.created.at(-1)).toMatchObject({ kind: "bash", container: null });
});

test("direct shortcuts Ctrl+Shift+1/2/3 and tab switching", async ({ page }) => {
  await gotoEmptyApp(page);

  await ctrlShift(page, "Digit2", "2");
  await ctrlShift(page, "Digit1", "1");
  await ctrlShift(page, "Digit2", "2");
  await expectTitles(page, ["Bash", "Hermes", "Bash"]);

  const state = await getState(page);
  expect(state.created.map((entry) => entry.kind)).toEqual(["bash", "hermes", "bash"]);

  // Alt+physical digit selects a tab; digits map to tab order, not to labels.
  await pressKey(page, { key: "&", code: "Digit1", altKey: true });
  expect(await activeTabTitle(page)).toBe("Bash");
  await pressKey(page, { key: "é", code: "Digit2", altKey: true });
  expect(await activeTabTitle(page)).toBe("Hermes");
  await pressKey(page, { key: '"', code: "Digit3", altKey: true });
  expect(await activeTabTitle(page)).toBe("Bash");
  await pressKey(page, { key: "ç", code: "Digit9", altKey: true });
  expect(await activeTabTitle(page)).toBe("Bash");

  // Ctrl+Tab cycles forward and wraps; Ctrl+Shift+Tab goes backward.
  await pressKey(page, { key: "Tab", code: "Tab", ctrlKey: true });
  expect(await activeTabTitle(page)).toBe("Bash");
  await page.locator("#tabs .tab").nth(0).click();
  expect(await activeTabTitle(page)).toBe("Bash");
  await pressKey(page, { key: "Tab", code: "Tab", ctrlKey: true });
  const afterFirst = await page.locator("#tabs .tab.active").getAttribute("data-tab-id");
  await pressKey(page, { key: "Tab", code: "Tab", ctrlKey: true });
  expect(await page.locator("#tabs .tab.active").getAttribute("data-tab-id")).not.toBe(afterFirst);
  await pressKey(page, { key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true });
  expect(await page.locator("#tabs .tab.active").getAttribute("data-tab-id")).toBe(afterFirst);

  // AltGr (Ctrl+Alt) is never an application shortcut.
  await pressKey(page, { key: "1", code: "Digit1", ctrlKey: true, altKey: true, shiftKey: true });
  await expectTitles(page, ["Bash", "Hermes", "Bash"]);
});

test("tab close: confirmation, button, middle click and Ctrl+Shift+W", async ({ page }) => {
  await gotoEmptyApp(page);
  await ctrlShift(page, "Digit2", "2");
  await ctrlShift(page, "Digit1", "1");
  await ctrlShift(page, "Digit2", "2");
  await expectTitles(page, ["Bash", "Hermes", "Bash"]);

  const modal = page.locator("#modal-root");
  const confirm = modal.locator('[data-modal-confirm="true"]');
  const cancel = modal.locator('[data-modal-cancel="true"]');

  // Ctrl+Shift+W on the active tab asks for confirmation; Cancel keeps it.
  await pressKey(page, { key: "W", code: "KeyZ", ctrlKey: true, shiftKey: true });
  await expect(modal).toHaveClass(/open/);
  await expect(modal.locator(".modal-title")).toHaveText("Close tab?");
  await expect(modal.locator(".modal-message")).toContainText("Bash");
  await cancel.click();
  await expect(modal).not.toHaveClass(/open/);
  await expectTitles(page, ["Bash", "Hermes", "Bash"]);
  expect((await getState(page)).closed).toHaveLength(0);

  // Confirm with the primary button.
  await pressKey(page, { key: "W", code: "KeyZ", ctrlKey: true, shiftKey: true });
  await expect(modal).toHaveClass(/open/);
  await confirm.click();
  await expectTitles(page, ["Bash", "Hermes"]);
  await expect.poll(async () => (await getState(page)).closed.length).toBe(1);

  // Mouse wheel click on an inactive tab asks for confirmation too.
  await page.locator("#tabs .tab").nth(0).click({ button: "middle" });
  await expect(modal).toHaveClass(/open/);
  await expect(modal.locator(".modal-message")).toContainText('"Bash"');
  await cancel.click();
  await expectTitles(page, ["Bash", "Hermes"]);

  await page.locator("#tabs .tab").nth(0).click({ button: "middle" });
  await confirm.click();
  await expectTitles(page, ["Hermes"]);
  await expect.poll(async () => (await getState(page)).closed.length).toBe(2);

  // Close the X button on the remaining tab.
  await page.locator("#tabs .tab .tab-close").click();
  await expect(modal).toHaveClass(/open/);
  await expect(modal.locator(".modal-message")).toContainText('"Hermes"');
  await confirm.click();
  await expectTitles(page, []);
  await expect(page.locator("#stage > *")).toHaveCount(0);
  await expect.poll(async () => (await getState(page)).closed.length).toBe(3);
});

test("container: none running, one, several, Docker error and cancellation", async ({ page }) => {
  await gotoEmptyApp(page);
  const modal = page.locator("#modal-root");

  // Zero container: a clear message, no tab.
  await ctrlShift(page, "Digit3", "3");
  await expect(modal).toHaveClass(/open/);
  await expect(modal.locator(".modal-title")).toHaveText("No running containers");
  await expect(modal.locator(".modal-message")).toContainText('starts with "hermes-"');
  await expectTitles(page, []);
  await page.keyboard.press("Escape");
  await expect(modal).not.toHaveClass(/open/);

  // Docker unavailable: explicit error modal.
  await patchState(page, { listContainersError: "Docker is not available (test)." });
  await ctrlShift(page, "Digit3", "3");
  await expect(modal.locator(".modal-title")).toHaveText("Docker unavailable");
  await expect(modal.locator(".modal-message")).toContainText("Docker is not available (test).");
  await modal.locator(".btn-primary").click();
  await patchState(page, { listContainersError: null });

  // Stale busy result after Cancel must be ignored.
  await patchState(page, {
    listContainersDelayMs: 300,
    containers: ["hermes-b", "hermes-a"],
  });
  await ctrlShift(page, "Digit3", "3");
  await expect(modal.locator(".modal-title")).toHaveText("Running containers");
  await expect(modal.locator(".modal-message")).toContainText("Looking for running Docker containers");
  await modal.locator('[data-modal-cancel="true"]').click();
  await expect(modal).not.toHaveClass(/open/);
  await page.waitForTimeout(400);
  await expect(modal).not.toHaveClass(/open/);
  await expectTitles(page, []);

  // Multiple containers: sorted picker.
  await patchState(page, {
    listContainersDelayMs: 0,
    containers: ["hermes-b", "hermes-a", "postgres"],
  });
  await ctrlShift(page, "Digit3", "3");
  await expect(modal.locator(".modal-title")).toHaveText("Choose a container");
  const items = modal.locator(".modal-list-item");
  await expect(items).toHaveText(["hermes-a", "hermes-b"]);
  await items.nth(1).click();
  await expectTitles(page, ["Hermes Container"]);
  await expect(page.locator(".terminal-pane.active .terminal-loading")).toBeHidden();
  let state = await getState(page);
  expect(state.created.at(-1)).toMatchObject({ kind: "container", container: "hermes-b" });

  // A single container starts directly, without a picker.
  await patchState(page, { containers: ["hermes-web-1"] });
  await ctrlShift(page, "Digit3", "3");
  await expectTitles(page, ["Hermes Container", "Hermes Container"]);
  await expect(page.locator("#modal-root")).not.toHaveClass(/open/);
  await expect(page.locator(".terminal-pane.active .terminal-loading")).toBeHidden();
  state = await getState(page);
  expect(state.created.at(-1)).toMatchObject({ kind: "container", container: "hermes-web-1" });
});

test("rename by double-click and reorder by drag and drop", async ({ page }) => {
  await gotoEmptyApp(page);
  await ctrlShift(page, "Digit2", "2");
  await ctrlShift(page, "Digit1", "1");
  await ctrlShift(page, "Digit2", "2");
  await expectTitles(page, ["Bash", "Hermes", "Bash"]);

  async function rename(index: number, value: string, commitWith: "Enter" | "Escape" = "Enter") {
    await page.locator("#tabs .tab").nth(index).dblclick();
    const input = page.locator("#tabs .tab .tab-rename");
    await expect(input).toBeVisible();
    await input.fill(value);
    await page.keyboard.press(commitWith);
    await expect(input).toHaveCount(0);
  }

  await rename(0, "Alpha");
  await rename(1, "Beta");
  await rename(2, "Gamma");
  await expectTitles(page, ["Alpha", "Beta", "Gamma"]);

  // Escape cancels the rename.
  await rename(1, "Cancelled", "Escape");
  await expectTitles(page, ["Alpha", "Beta", "Gamma"]);

  // Dragging Alpha onto the centre of Gamma inserts it before Gamma.
  await page.locator("#tabs .tab").nth(0).dragTo(page.locator("#tabs .tab").nth(2));
  await expectTitles(page, ["Beta", "Alpha", "Gamma"]);

  await page.locator("#tabs .tab").nth(2).dragTo(page.locator("#tabs .tab").nth(0));
  await expectTitles(page, ["Gamma", "Beta", "Alpha"]);

  // The active pane follows the tab identity, not its position.
  await page.locator("#tabs .tab", { hasText: "Alpha" }).click();
  expect(await activeTabTitle(page)).toBe("Alpha");
  await page.locator("#tabs .tab", { hasText: "Gamma" }).click();
  expect(await activeTabTitle(page)).toBe("Gamma");
});

test("selection, copy, multi-line paste and shortcuts left to the shell", async ({ page }) => {
  await gotoEmptyApp(page);
  const id = await openBashAndWait(page);
  const screen = page.locator(".terminal-pane.active .xterm-screen");

  // Bracketed paste: the shell enables it, then Ctrl+V pastes CRLF text.
  await emitOutput(page, id, "\x1b[?2004h");
  await patchState(page, { clipboardText: "echo un\r\necho deux\r\n" });
  await page.waitForTimeout(50);
  await screen.click({ position: { x: 160, y: 20 } });
  await page.keyboard.press("Control+V");
  await expect.poll(async () => (await getState(page)).writes.length).toBeGreaterThan(0);

  let state = await getState(page);
  let lastWrite = state.writes.at(-1)!.data;
  // xterm.js rewrites line endings to CR, the byte Enter sends to a terminal;
  // bracketed paste framing tells the shell to insert the text as pasted data
  // instead of executing each line. There must be no CRLF or LF left.
  expect(lastWrite).toBe("\x1b[200~echo un\recho deux\r\x1b[201~");
  expect(lastWrite).not.toContain("\n");
  expect(lastWrite).not.toContain("\r\n");

  // Let the terminal show a marker line we can select with the mouse.
  await emitOutput(page, id, "\x1b[?2004l\r\nMOT_A_MOT_B\r\n");
  const markerRow = page.locator(".terminal-pane.active .xterm-rows > div").filter({ hasText: "MOT_A_MOT_B" });
  await expect(markerRow).toHaveCount(1);
  const box = await markerRow.boundingBox();
  expect(box).not.toBeNull();

  const beforeCopyWrites = (await getState(page)).writes.length;
  await page.mouse.move(box!.x + Math.min(box!.width - 4, 150), box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + 1, box!.y + box!.height / 2, { steps: 12 });
  await page.mouse.up();

  await page.keyboard.press("Control+C");
  await expect.poll(async () => (await getState(page)).clipboardText).toContain("MOT_A_MOT_B");
  state = await getState(page);
  expect(state.writes.length).toBe(beforeCopyWrites);

  // With no selection, Ctrl+C must send the interrupt character to the shell.
  await screen.click({ position: { x: 140, y: 220 } });
  const afterCopyWrites = state.writes.length;
  await page.keyboard.press("Control+C");
  await expect.poll(async () => (await getState(page)).writes.length).toBeGreaterThan(afterCopyWrites);
  state = await getState(page);
  expect(state.writes.slice(afterCopyWrites).map((entry) => entry.data).join("")).toContain("\x03");

  // Everything else goes to the shell.
  const beforeShellKeys = state.writes.length;
  await page.keyboard.press("Control+W");
  await page.keyboard.press("Control+R");
  await page.keyboard.type("abc");
  await expect
    .poll(async () => (await getState(page)).writes.slice(beforeShellKeys).map((entry) => entry.data).join(""))
    .toContain("abc");
  const shellData = (await getState(page)).writes.slice(beforeShellKeys).map((entry) => entry.data).join("");
  expect(shellData).toContain("\x17");
  expect(shellData).toContain("\x12");

  // Window resize propagates to the backend PTY.
  const initial = (await getState(page)).created[0]!;
  await page.setViewportSize({ width: 760, height: 480 });
  await expect
    .poll(async () => {
      const resizes = (await getState(page)).resizes.filter((entry) => entry.id === id);
      const last = resizes.at(-1);
      return last ? last.cols < initial.cols && last.rows < initial.rows : false;
    })
    .toBe(true);
});

test("launch error, natural exit and quitting the app with confirmation", async ({ page }) => {
  await gotoEmptyApp(page);
  const modal = page.locator("#modal-root");

  // Hermes missing: modal error, no orphan tab.
  await patchState(page, {
    createErrorByKind: { hermes: 'Hermes was not found in WSL distribution "Debian".' },
  });
  await ctrlShift(page, "Digit1", "1");
  await expect(modal).toHaveClass(/open/);
  await expect(modal.locator(".modal-title")).toHaveText("Could not open the session");
  await expect(modal.locator(".modal-message")).toContainText("Hermes was not found");
  await expectTitles(page, []);
  expect((await getState(page)).created).toHaveLength(1);
  await modal.locator(".btn-primary").click();
  await expect(modal).not.toHaveClass(/open/);
  await patchState(page, { createErrorByKind: {} });

  // A natural exit closes the tab without confirmation and asks the backend to clean up.
  const id = await openBashAndWait(page);
  await expectTitles(page, ["Bash"]);
  await exitSession(page, id);
  await expectTitles(page, []);
  await expect(modal).not.toHaveClass(/open/);
  await expect.poll(async () => (await getState(page)).closed).toContain(id);

  // Quit with an open tab: confirmation, Cancel, then Quit with a delay.
  await openBashAndWait(page);
  await expectTitles(page, ["Bash"]);
  await page.locator("#btn-close").click();
  await expect(modal).toHaveClass(/open/);
  await expect(modal.locator(".modal-title")).toHaveText("Quit Hermes Terminal?");
  await expect(modal.locator(".modal-message")).toHaveText("1 open session will be stopped.");
  let state = await getState(page);
  expect(state.destroyed).toBe(false);
  await modal.locator('[data-modal-cancel="true"]').click();
  await expect(modal).not.toHaveClass(/open/);
  await expectTitles(page, ["Bash"]);

  await patchState(page, { closeAllDelayMs: 150 });
  await page.locator("#btn-close").click();
  await expect(modal).toHaveClass(/open/);
  const quit = modal.locator('[data-modal-confirm="true"]');
  await quit.click();
  await expect(quit).toBeDisabled();
  await expect(quit).toHaveText("Closing…");
  state = await getState(page);
  expect(state.destroyed).toBe(false);
  await expect.poll(async () => (await getState(page)).destroyed).toBe(true);
  state = await getState(page);
  expect(state.closeAllCalls).toBe(1);
});

test("quitting during an in-flight creation waits for the session before closing everything", async ({ page }) => {
  await gotoEmptyApp(page);
  const modal = page.locator("#modal-root");

  await patchState(page, { createDelayMs: 1200 });
  await ctrlShift(page, "Digit2", "2");
  await expectTitles(page, ["Bash"]);
  await page.locator("#btn-close").click();
  await expect(modal.locator(".modal-title")).toHaveText("Quit Hermes Terminal?");
  await modal.locator('[data-modal-confirm="true"]').click();
  await expect(modal.locator('[data-modal-confirm="true"]')).toContainText("Closing…");

  // close_all_sessions must not run before the in-flight create_session landed.
  let state = await getState(page);
  expect(state.closeAllCalls).toBe(0);
  expect(state.created).toHaveLength(1);
  await expect.poll(async () => (await getState(page)).closeAllCalls).toBe(1);
  await expect.poll(async () => (await getState(page)).destroyed).toBe(true);
  state = await getState(page);
  expect(state.created).toHaveLength(1);
});

test("title bar: drag, double-click to maximize and window buttons", async ({ page }) => {
  await gotoEmptyApp(page);
  const dragSpace = page.locator("#drag-space");
  const box = await dragSpace.boundingBox();
  expect(box).not.toBeNull();
  const cx = box!.x + box!.width / 2;
  const cy = box!.y + box!.height / 2;

  // Double-click on the empty bar toggles maximize.
  await page.mouse.dblclick(cx, cy);
  await expect.poll(async () => (await getState(page)).maximized).toBe(true);
  await expect(page.locator("#btn-maximize")).toHaveClass(/is-maximized/);
  await expect(page.locator("#btn-maximize")).toHaveAttribute("aria-label", "Restore");

  await page.mouse.dblclick(cx, cy);
  await expect.poll(async () => (await getState(page)).maximized).toBe(false);
  await expect(page.locator("#btn-maximize")).toHaveAttribute("aria-label", "Maximize");

  // A single click does not toggle.
  await page.mouse.click(cx, cy);
  expect((await getState(page)).maximized).toBe(false);

  // Dragging after a small threshold starts the native window drag.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy + 12, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await getState(page)).dragCalls).toBe(1);
  expect((await getState(page)).maximized).toBe(false);

  // Minimize and maximize buttons.
  await page.locator("#btn-minimize").click();
  await expect.poll(async () => (await getState(page)).minimized).toBe(1);
  await page.locator("#btn-maximize").click();
  await expect.poll(async () => (await getState(page)).maximized).toBe(true);
  await page.locator("#btn-maximize").click();
  await expect.poll(async () => (await getState(page)).maximized).toBe(false);

  // Clicking the tab does not drag the window.
  await ctrlShift(page, "Digit2", "2");
  await expectTitles(page, ["Bash"]);
  const dragsBefore = (await getState(page)).dragCalls;
  await page.locator("#tabs .tab").first().click();
  expect((await getState(page)).dragCalls).toBe(dragsBefore);
});

test("tab title and logo follow the foreground program, Bash <-> Hermes", async ({ page }) => {
  await gotoEmptyApp(page);
  const id = await openBashAndWait(page);

  await expectTitles(page, ["Bash"]);
  const logo = page.locator("#tabs .tab .tab-logo");
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("src", /logo-bash/);

  // Typing `hermes` in Bash turns the tab into Hermes, with the Hermes logo.
  await patchState(page, { foregroundBySession: { [id]: "hermes" } });
  await expectTitles(page, ["Hermes"]);
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("src", /logo-hermes/);

  // A manual rename survives activity changes; the logo still follows.
  await page.locator("#tabs .tab.active").dblclick();
  const input = page.locator("#tabs .tab .tab-rename");
  await expect(input).toBeVisible();
  await input.fill("My Hermes");
  await page.keyboard.press("Enter");
  await expectTitles(page, ["My Hermes"]);
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("src", /logo-hermes/);

  await patchState(page, { foregroundBySession: { [id]: "bash" } });
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("src", /logo-bash/);
  await expectTitles(page, ["My Hermes"]);

  // Clearing the custom title resumes automatic titles for the current activity.
  await page.locator("#tabs .tab.active").dblclick();
  await expect(page.locator("#tabs .tab .tab-rename")).toBeVisible();
  await page.locator("#tabs .tab .tab-rename").fill("");
  await page.keyboard.press("Enter");
  await expectTitles(page, ["Bash"]);

  // Leaving Hermes back to Bash and starting Hermes again both update the tab.
  await patchState(page, { foregroundBySession: { [id]: "hermes" } });
  await expectTitles(page, ["Hermes"]);
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("src", /logo-hermes/);
  await patchState(page, { foregroundBySession: { [id]: "bash" } });
  await expectTitles(page, ["Bash"]);
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("src", /logo-bash/);

  // `docker exec -it` from Bash (e.g. a `cd-hermes` alias) turns the tab into
  // Hermes Container with the container logo, and back to Bash on exit.
  await patchState(page, { foregroundBySession: { [id]: "container" } });
  await expectTitles(page, ["Hermes Container"]);
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("src", /logo-container/);
  await patchState(page, { foregroundBySession: { [id]: "bash" } });
  await expectTitles(page, ["Bash"]);
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("src", /logo-bash/);
});

test("reference screenshots", async ({ page }) => {
  await gotoApp(page);
  await expectTitles(page, ["Bash"]);
  await expect(page.locator(".terminal-pane.active .terminal-loading")).toBeHidden();
  await page.screenshot({ path: "test-results/screenshots/ui-start.png" });

  await page.locator("#launcher-toggle").click();
  await page.screenshot({ path: "test-results/screenshots/ui-menu.png" });
  await page.keyboard.press("Escape");

  await ctrlShift(page, "Digit1", "1");
  await ctrlShift(page, "Digit2", "2");
  await patchState(page, { containers: ["hermes-web-1", "hermes-api-1"] });
  await ctrlShift(page, "Digit3", "3");
  await page.locator(".modal-list-item").first().click();
  // Re-open the launcher so the screenshot shows tabs plus the dropdown menu.
  await page.locator("#launcher-toggle").click();
  await page.screenshot({ path: "test-results/screenshots/ui-tabs.png" });
  await page.keyboard.press("Escape");
  await page.locator("#btn-close").click();
  await expect(page.locator("#modal-root")).toHaveClass(/open/);
  await page.screenshot({ path: "test-results/screenshots/ui-quit.png" });
});

test("wheel scrolling stays put when scrolling up and re-attaches to the bottom while output streams", async ({ page }) => {
  await gotoEmptyApp(page);
  const id = await openBashAndWait(page);
  const viewport = page.locator(".terminal-pane.active .xterm-viewport");
  const metrics = () =>
    viewport.evaluate((el) => ({
      top: el.scrollTop,
      max: el.scrollHeight - el.clientHeight,
    }));

  // Fill the scrollback so the viewport has somewhere to scroll.
  const fill = Array.from({ length: 120 }, (_, i) => `fill ${i}\r\n`).join("");
  await emitOutput(page, id, fill);
  await expect.poll(async () => (await metrics()).max).toBeGreaterThan(400);

  await page.mouse.move(550, 400);

  // Keep printing lines, like a response being streamed into the tab.
  await page.evaluate((sessionId) => {
    const api = (window as unknown as {
      __E2E__: { emitOutput: (sessionId: string, value: string) => Promise<void> };
    }).__E2E__;
    let n = 0;
    (window as unknown as { __streamTimer: number }).__streamTimer = window.setInterval(() => {
      n += 1;
      void api.emitOutput(sessionId, `stream ${n} ${"word ".repeat(12)}\r\n`);
    }, 30);
  }, id);

  // Let a few lines stream in so the tab is actively following at the bottom.
  await page.waitForTimeout(300);
  const following = await metrics();
  expect(following.max - following.top).toBeLessThan(2);

  // Scrolling up during the stream sticks: output must not snap the view back.
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => {
    const { top, max } = await metrics();
    return top < max;
  }).toBe(true);
  const up = await metrics();
  await page.waitForTimeout(250);
  const upLater = await metrics();
  expect(upLater.top).toBe(up.top);
  expect(upLater.max).toBeGreaterThanOrEqual(up.max);

  // Wheeling down reaches the bottom even while lines keep arriving, then follows.
  let atBottom = false;
  for (let i = 0; i < 30; i++) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(50);
    const { top, max } = await metrics();
    if (max - top < 2) {
      atBottom = true;
      break;
    }
  }
  expect(atBottom).toBe(true);
  const bottom1 = await metrics();
  await page.waitForTimeout(300);
  const bottom2 = await metrics();
  expect(bottom2.max).toBeGreaterThan(bottom1.max);
  expect(bottom2.max - bottom2.top).toBeLessThan(2);

  await page.evaluate(() => clearInterval((window as unknown as { __streamTimer: number }).__streamTimer));
});
