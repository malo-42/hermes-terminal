import { describe, expect, it } from "vitest";
import { wheelLines } from "./wheelScroll";

describe("wheelLines", () => {
  it("converts pixel deltas to whole lines and keeps the remainder", () => {
    expect(wheelLines(40, 0, 20, 30, 0)).toEqual({ lines: 2, partial: 0 });
    expect(wheelLines(50, 0, 20, 30, 0)).toEqual({ lines: 2, partial: 0.5 });
    expect(wheelLines(30, 0, 20, 30, 0.5)).toEqual({ lines: 2, partial: 0 });
  });

  it("accumulates small trackpad deltas until a full row is reached", () => {
    let partial = 0;
    let total = 0;
    for (let i = 0; i < 4; i++) {
      const step = wheelLines(5, 0, 20, 30, partial);
      partial = step.partial;
      total += step.lines;
    }
    expect(total).toBe(1);
    expect(partial).toBe(0);
  });

  it("keeps the sign for upward scrolling", () => {
    expect(wheelLines(-60, 0, 20, 30, 0)).toEqual({ lines: -3, partial: 0 });
    expect(wheelLines(-50, 0, 20, 30, 0)).toEqual({ lines: -2, partial: -0.5 });
    expect(wheelLines(-30, 0, 20, 30, -0.5)).toEqual({ lines: -2, partial: 0 });
  });

  it("handles line and page delta modes and sensitivity", () => {
    expect(wheelLines(3, 1, 20, 30, 0)).toEqual({ lines: 3, partial: 0 });
    expect(wheelLines(-1, 1, 20, 30, 0, 5)).toEqual({ lines: -5, partial: 0 });
    expect(wheelLines(1, 2, 20, 30, 0)).toEqual({ lines: 30, partial: 0 });
    expect(wheelLines(40, 0, 20, 30, 0, 5)).toEqual({ lines: 10, partial: 0 });
  });

  it("ignores zero deltas and unknown row height", () => {
    expect(wheelLines(0, 0, 20, 30, 0.25)).toEqual({ lines: 0, partial: 0.25 });
    expect(wheelLines(40, 0, 0, 30, 0.25)).toEqual({ lines: 0, partial: 0.25 });
  });
});
