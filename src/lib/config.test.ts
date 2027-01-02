import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, normalizeConfig } from "./config";

describe("normalizeConfig", () => {
  it("returns defaults for missing or invalid input", () => {
    expect(normalizeConfig(undefined)).toEqual(DEFAULT_CONFIG);
    expect(normalizeConfig("nope")).toEqual(DEFAULT_CONFIG);
    expect(normalizeConfig({})).toEqual(DEFAULT_CONFIG);
    expect(normalizeConfig({ fontSize: "15", showReasoning: "false" })).toEqual(DEFAULT_CONFIG);
  });

  it("disables reasoning by default and keeps ten conversations", () => {
    expect(DEFAULT_CONFIG.showReasoning).toBe(false);
    expect(DEFAULT_CONFIG.maxConversations).toBe(10);
  });

  it("keeps valid user values", () => {
    expect(
      normalizeConfig({ fontSize: 20, scrollback: 5000, maxConversations: 25, showReasoning: true }),
    ).toEqual({ fontSize: 20, scrollback: 5000, maxConversations: 25, showReasoning: true });
  });

  it("clamps out-of-range numbers", () => {
    expect(normalizeConfig({ fontSize: 1 }).fontSize).toBe(8);
    expect(normalizeConfig({ fontSize: 400 }).fontSize).toBe(40);
    expect(normalizeConfig({ scrollback: 10 }).scrollback).toBe(100);
    expect(normalizeConfig({ maxConversations: 0 }).maxConversations).toBe(1);
    expect(normalizeConfig({ maxConversations: 999 }).maxConversations).toBe(100);
  });
});
