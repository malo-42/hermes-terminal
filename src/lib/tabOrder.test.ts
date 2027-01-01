import { describe, expect, it } from "vitest";
import { neighborIndexAfterClose, reorderTabs } from "./tabOrder";

const ids = (tabs: Array<{ id: string }>) => tabs.map((tab) => tab.id);
const tabs = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];

describe("reorderTabs", () => {
  it("moves a tab after a later tab", () => {
    expect(ids(reorderTabs(tabs, "a", "c", true) ?? [])).toEqual(["b", "c", "a", "d"]);
  });

  it("moves a tab before an earlier tab", () => {
    expect(ids(reorderTabs(tabs, "d", "a", false) ?? [])).toEqual(["d", "a", "b", "c"]);
  });

  it("moves a tab before a later tab", () => {
    expect(ids(reorderTabs(tabs, "a", "d", false) ?? [])).toEqual(["b", "c", "a", "d"]);
  });

  it("moves a tab after an earlier tab", () => {
    expect(ids(reorderTabs(tabs, "d", "b", true) ?? [])).toEqual(["a", "b", "d", "c"]);
  });

  it("returns null for no-op and unknown ids", () => {
    expect(reorderTabs(tabs, "b", "b", true)).toBeNull();
    expect(reorderTabs(tabs, "b", "a", true)).toBeNull();
    expect(reorderTabs(tabs, "missing", "a", true)).toBeNull();
    expect(reorderTabs(tabs, "a", "missing", true)).toBeNull();
  });

  it("does not mutate the input array", () => {
    const input = tabs.slice();
    reorderTabs(input, "a", "c", true);
    expect(ids(input)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("neighborIndexAfterClose", () => {
  it("selects the right neighbour, then the left one at the end", () => {
    expect(neighborIndexAfterClose(3, 0)).toBe(0);
    expect(neighborIndexAfterClose(3, 1)).toBe(1);
    expect(neighborIndexAfterClose(3, 3)).toBe(2);
    expect(neighborIndexAfterClose(1, 2)).toBe(0);
    expect(neighborIndexAfterClose(0, 0)).toBeNull();
  });
});
