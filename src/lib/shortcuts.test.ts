import { describe, expect, it } from "vitest";
import { digitFromCode, resolveShortcut, type KeyEventLike } from "./shortcuts";

function key(overrides: Partial<KeyEventLike>): KeyEventLike {
  return {
    code: "KeyA",
    key: "a",
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...overrides,
  };
}

const closed = { menuOpen: false, hasSelection: false };

describe("digitFromCode", () => {
  it("reads physical digit keys on any layout", () => {
    expect(digitFromCode("Digit1")).toBe(1);
    expect(digitFromCode("Digit9")).toBe(9);
    expect(digitFromCode("Numpad3")).toBe(3);
    expect(digitFromCode("Digit0")).toBeNull();
    expect(digitFromCode("Key1")).toBeNull();
  });
});

describe("resolveShortcut", () => {
  it("opens Hermes, Bash and Container with Ctrl+Shift+physical digit", () => {
    // On AZERTY the unshifted Digit1 key produces "&"; event.key is irrelevant.
    expect(resolveShortcut(key({ code: "Digit1", key: "&", ctrlKey: true, shiftKey: true }), closed)).toEqual({
      type: "launch",
      kind: "hermes",
    });
    expect(resolveShortcut(key({ code: "Digit2", key: "1", ctrlKey: true, shiftKey: true }), closed)).toEqual({
      type: "launch",
      kind: "bash",
    });
    expect(resolveShortcut(key({ code: "Digit3", key: "2", ctrlKey: true, shiftKey: true }), closed)).toEqual({
      type: "launch",
      kind: "container",
    });
  });

  it("never treats Ctrl+Alt as an application shortcut (AltGr on AZERTY)", () => {
    expect(
      resolveShortcut(key({ code: "Digit1", key: "1", ctrlKey: true, shiftKey: true, altKey: true }), closed),
    ).toBeNull();
    expect(resolveShortcut(key({ code: "KeyC", key: "c", ctrlKey: true, altKey: true }), { ...closed, hasSelection: true })).toBeNull();
    expect(resolveShortcut(key({ code: "KeyV", key: "v", ctrlKey: true, altKey: true }), closed)).toBeNull();
  });

  it("uses bare physical digits while the menu is open", () => {
    const menu = { ...closed, menuOpen: true };
    // Unshifted AZERTY keys: &, é, " — event.key is not a digit.
    expect(resolveShortcut(key({ code: "Digit1", key: "&" }), menu)).toEqual({ type: "launch", kind: "hermes" });
    expect(resolveShortcut(key({ code: "Digit2", key: "é" }), menu)).toEqual({ type: "launch", kind: "bash" });
    expect(resolveShortcut(key({ code: "Digit3", key: '"', shiftKey: true }), menu)).toEqual({
      type: "launch",
      kind: "container",
    });
    expect(resolveShortcut(key({ code: "Numpad2", key: "2" }), menu)).toEqual({ type: "launch", kind: "bash" });
    expect(resolveShortcut(key({ code: "Escape", key: "Escape" }), menu)).toEqual({ type: "close-menu" });
    expect(resolveShortcut(key({ code: "Digit4", key: "'" }), menu)).toBeNull();
    expect(resolveShortcut(key({ code: "Digit1", key: "&", ctrlKey: true }), menu)).toBeNull();
  });

  it("maps Ctrl+Shift+T to a new Bash terminal and Ctrl+Shift+W by produced letter (AZERTY labels)", () => {
    expect(resolveShortcut(key({ code: "KeyT", key: "T", ctrlKey: true, shiftKey: true }), closed)).toEqual({
      type: "launch",
      kind: "bash",
    });
    // AZERTY: the key labelled W is at the physical KeyZ position.
    expect(resolveShortcut(key({ code: "KeyZ", key: "W", ctrlKey: true, shiftKey: true }), closed)).toEqual({
      type: "close-tab",
    });
    // The physical QWERTY W position is labelled Z on AZERTY and must not close.
    expect(resolveShortcut(key({ code: "KeyW", key: "Z", ctrlKey: true, shiftKey: true }), closed)).toBeNull();
  });

  it("opens terminal search with Ctrl+Shift+F and toggles the sidebar with Ctrl+Shift+B", () => {
    expect(resolveShortcut(key({ code: "KeyF", key: "F", ctrlKey: true, shiftKey: true }), closed)).toEqual({
      type: "find",
    });
    expect(resolveShortcut(key({ code: "KeyB", key: "B", ctrlKey: true, shiftKey: true }), closed)).toEqual({
      type: "toggle-sidebar",
    });
    expect(resolveShortcut(key({ code: "KeyF", key: "f", ctrlKey: true }), closed)).toBeNull();
    expect(resolveShortcut(key({ code: "KeyB", key: "b", ctrlKey: true }), closed)).toBeNull();
  });

  it("handles Ctrl+Tab and Ctrl+Shift+Tab", () => {
    expect(resolveShortcut(key({ code: "Tab", key: "Tab", ctrlKey: true }), closed)).toEqual({ type: "next-tab" });
    expect(resolveShortcut(key({ code: "Tab", key: "Tab", ctrlKey: true, shiftKey: true }), closed)).toEqual({
      type: "prev-tab",
    });
  });

  it("handles Alt+1..9 by physical digit", () => {
    expect(resolveShortcut(key({ code: "Digit5", key: "(", altKey: true }), closed)).toEqual({
      type: "select-tab",
      index: 4,
    });
    expect(resolveShortcut(key({ code: "Numpad9", key: "9", altKey: true }), closed)).toEqual({
      type: "select-tab",
      index: 8,
    });
    expect(resolveShortcut(key({ code: "Digit0", key: "à", altKey: true }), closed)).toBeNull();
    expect(resolveShortcut(key({ code: "Digit1", key: "1", altKey: true, shiftKey: true }), closed)).toBeNull();
  });

  it("copies with Ctrl+C only when there is a selection, otherwise leaves SIGINT to xterm", () => {
    expect(resolveShortcut(key({ code: "KeyC", key: "c", ctrlKey: true }), { ...closed, hasSelection: true })).toEqual({
      type: "copy",
    });
    expect(resolveShortcut(key({ code: "KeyC", key: "c", ctrlKey: true }), closed)).toBeNull();
    expect(
      resolveShortcut(key({ code: "KeyC", key: "C", ctrlKey: true, shiftKey: true }), { ...closed, hasSelection: true }),
    ).toBeNull();
  });

  it("pastes with Ctrl+V", () => {
    expect(resolveShortcut(key({ code: "KeyV", key: "v", ctrlKey: true }), closed)).toEqual({ type: "paste" });
    expect(resolveShortcut(key({ code: "KeyV", key: "V", ctrlKey: true, shiftKey: true }), closed)).toBeNull();
  });

  it("leaves all other Ctrl shortcuts to the shell", () => {
    expect(resolveShortcut(key({ code: "KeyW", key: "w", ctrlKey: true }), closed)).toBeNull();
    expect(resolveShortcut(key({ code: "KeyR", key: "r", ctrlKey: true }), closed)).toBeNull();
    expect(resolveShortcut(key({ code: "KeyL", key: "l", ctrlKey: true }), closed)).toBeNull();
    expect(resolveShortcut(key({ code: "KeyD", key: "d", ctrlKey: true }), closed)).toBeNull();
    expect(resolveShortcut(key({ code: "Digit1", key: "&" }), closed)).toBeNull();
  });
});
