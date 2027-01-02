import type { SessionKind } from "../types";
import { MENU_KINDS } from "../types";

export type ShortcutAction =
  | { type: "launch"; kind: SessionKind }
  | { type: "close-menu" }
  | { type: "close-tab" }
  | { type: "next-tab" }
  | { type: "prev-tab" }
  | { type: "select-tab"; index: number }
  | { type: "copy" }
  | { type: "paste" }
  | { type: "find" }
  | { type: "toggle-sidebar" };

export interface KeyEventLike {
  code: string;
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export interface ShortcutContext {
  menuOpen: boolean;
  hasSelection: boolean;
}

const DIGIT_CODE = /^(?:Digit|Numpad)([1-9])$/;

/**
 * Returns the digit carried by a physical key, independent of the keyboard
 * layout (AZERTY included). Digit1 is the key labelled "&" unshifted on
 * AZERTY, which is why menu digits and Alt+N must be read from event.code.
 */
export function digitFromCode(code: string): number | null {
  const match = DIGIT_CODE.exec(code);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isInteger(value) && value >= 1 && value <= 9 ? value : null;
}

/**
 * Maps a keydown event to an application shortcut. Returns null when the key
 * must be left alone for xterm.js / the shell.
 */
export function resolveShortcut(event: KeyEventLike, context: ShortcutContext): ShortcutAction | null {
  const { ctrlKey, shiftKey, altKey, metaKey, key, code } = event;
  const lowerKey = key.toLowerCase();
  const digit = digitFromCode(code);

  // While the launcher menu is open, bare 1/2/3 (physical keys) launch a
  // session. Shift is allowed so AZERTY users can either tap "&" or Shift+"1".
  if (context.menuOpen) {
    if (code === "Escape") {
      return { type: "close-menu" };
    }
    if (!ctrlKey && !altKey && !metaKey && digit !== null && digit <= 3) {
      const kind = MENU_KINDS[digit - 1];
      if (kind) return { type: "launch", kind };
    }
    // Any other combination falls through to the normal shortcuts. The caller
    // closes the menu and lets unhandled keys reach the shell.
  }

  // Never use Ctrl+Alt: on AZERTY that is AltGr.
  if (ctrlKey && shiftKey && !altKey && !metaKey) {
    if (digit !== null && digit <= 3) {
      const kind = MENU_KINDS[digit - 1];
      if (kind) return { type: "launch", kind };
    }
    // Letters are matched on the produced character so the key labelled W on
    // an AZERTY keyboard closes the tab, not the physical QWERTY W position.
    // Ctrl+Shift+T opens a default terminal (Bash), like the "+" button.
    if (lowerKey === "t") return { type: "launch", kind: "bash" };
    if (lowerKey === "w") return { type: "close-tab" };
    if (lowerKey === "f") return { type: "find" };
    if (lowerKey === "b") return { type: "toggle-sidebar" };
  }

  if (ctrlKey && !altKey && !metaKey && code === "Tab") {
    return shiftKey ? { type: "prev-tab" } : { type: "next-tab" };
  }

  if (altKey && !ctrlKey && !metaKey && !shiftKey && digit !== null) {
    return { type: "select-tab", index: digit - 1 };
  }

  if (ctrlKey && !shiftKey && !altKey && !metaKey) {
    if (lowerKey === "c" && context.hasSelection) {
      return { type: "copy" };
    }
    if (lowerKey === "v") {
      return { type: "paste" };
    }
  }

  return null;
}
