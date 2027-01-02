import { describe, expect, it } from "vitest";
import { defaultTabTitle, sanitizeTabTitle } from "./tabTitle";

describe("defaultTabTitle", () => {
  it("names the three session types", () => {
    expect(defaultTabTitle("hermes")).toBe("Hermes");
    expect(defaultTabTitle("bash")).toBe("Bash");
    expect(defaultTabTitle("container")).toBe("Hermes Container");
  });
});

describe("sanitizeTabTitle", () => {
  it("trims, collapses whitespace and falls back when empty", () => {
    expect(sanitizeTabTitle("  My   tab  ", "Bash")).toBe("My tab");
    expect(sanitizeTabTitle("   ", "Bash")).toBe("Bash");
    expect(sanitizeTabTitle("", "Hermes")).toBe("Hermes");
  });

  it("limits the length", () => {
    const long = "x".repeat(100);
    expect(sanitizeTabTitle(long, "Bash")).toHaveLength(48);
  });
});
