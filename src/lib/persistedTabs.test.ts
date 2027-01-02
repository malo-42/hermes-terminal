import { describe, expect, it } from "vitest";
import { parseSavedTabs, serializeSavedTabs, type SavedTab } from "./persistedTabs";

const full: SavedTab = {
  kind: "hermes",
  container: null,
  title: "Plan Q2",
  customTitle: true,
  command: null,
  resumeId: "20260102_101010_abcd",
  fileKey: null,
};

describe("parseSavedTabs", () => {
  it("round-trips valid tabs", () => {
    expect(parseSavedTabs(serializeSavedTabs([full]))).toEqual([full]);
  });

  it("returns an empty list for missing or broken storage", () => {
    expect(parseSavedTabs(null)).toEqual([]);
    expect(parseSavedTabs("not json")).toEqual([]);
    expect(parseSavedTabs("{}")).toEqual([]);
    expect(parseSavedTabs("[null, 3, {\"kind\":\"nope\"}]")).toEqual([]);
  });

  it("drops unsafe containers, ids and commands", () => {
    const parsed = parseSavedTabs(
      JSON.stringify([
        { kind: "container", container: "postgres", title: "x" },
        { kind: "container", container: "hermes-web-1", title: "Hermes Container" },
        { kind: "hermes", title: "Chat", resumeId: "bad id\nrm -rf /" },
        { kind: "bash", title: "Config", command: "vim x\nvim y" },
      ]),
    );
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({ kind: "container", container: "hermes-web-1" });
    expect(parsed[1]).toMatchObject({ kind: "hermes", resumeId: null, command: null });
    expect(parsed[1]!.title).toBe("Chat");
    expect(parsed[2]).toMatchObject({ kind: "bash", command: null, title: "Config" });
  });

  it("keeps config and note tabs with their command and file key", () => {
    const parsed = parseSavedTabs(
      JSON.stringify([
        {
          kind: "bash",
          container: null,
          title: "Config",
          customTitle: true,
          command: "vim ~/.config/hermes-terminal/config.json",
          resumeId: null,
          fileKey: "config",
        },
      ]),
    );
    expect(parsed).toEqual([
      {
        kind: "bash",
        container: null,
        title: "Config",
        customTitle: true,
        command: "vim ~/.config/hermes-terminal/config.json",
        resumeId: null,
        fileKey: "config",
      },
    ]);
  });

  it("fills sensible defaults for partial entries", () => {
    const parsed = parseSavedTabs(JSON.stringify([{ kind: "bash" }]));
    expect(parsed).toEqual([
      {
        kind: "bash",
        container: null,
        title: "Bash",
        customTitle: false,
        command: null,
        resumeId: null,
        fileKey: null,
      },
    ]);
  });
});
