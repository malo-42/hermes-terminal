export interface WheelScroll {
  /** Whole lines to scroll (negative = up / older output). */
  lines: number;
  /** Unused pixel fraction carried to the next wheel event (trackpads). */
  partial: number;
}

/**
 * Converts a wheel delta into whole terminal lines, mirroring xterm.js'
 * Viewport.getLinesScrolled(): pixel deltas accumulate fractionally, line
 * deltas are already lines, page deltas count rows.
 */
export function wheelLines(
  deltaY: number,
  deltaMode: number,
  rowHeight: number,
  rows: number,
  partial: number,
  sensitivity = 1,
): WheelScroll {
  if (deltaY === 0 || rowHeight <= 0) return { lines: 0, partial };
  if (deltaMode === 1) {
    // DOM_DELTA_LINE
    return { lines: Math.trunc(deltaY * sensitivity), partial };
  }
  let pixels = deltaY * sensitivity;
  if (deltaMode === 2) {
    // DOM_DELTA_PAGE
    pixels *= rows * rowHeight;
  }
  const total = partial + pixels / rowHeight;
  const lines = Math.trunc(total);
  return { lines, partial: total - lines };
}
