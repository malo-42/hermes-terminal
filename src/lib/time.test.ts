import { describe, expect, it } from "vitest";
import { formatRelativeTime } from "./time";

const NOW = Date.UTC(2027, 0, 2, 12, 0, 0);

describe("formatRelativeTime", () => {
  it("formats recent timestamps compactly", () => {
    const nowSeconds = NOW / 1000;
    expect(formatRelativeTime(0, NOW)).toBe("");
    expect(formatRelativeTime(nowSeconds - 10, NOW)).toBe("now");
    expect(formatRelativeTime(nowSeconds - 5 * 60, NOW)).toBe("5m");
    expect(formatRelativeTime(nowSeconds - 3 * 3600, NOW)).toBe("3h");
    expect(formatRelativeTime(nowSeconds - 2 * 86400, NOW)).toBe("2d");
  });

  it("falls back to an ISO date for old conversations", () => {
    const old = Date.UTC(2025, 11, 31, 10, 0, 0) / 1000;
    expect(formatRelativeTime(old, NOW)).toBe("2025-12-31");
  });

  it("does not go negative for future timestamps", () => {
    expect(formatRelativeTime(NOW / 1000 + 3600, NOW)).toBe("now");
  });
});
