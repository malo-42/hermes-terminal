import { describe, expect, it } from "vitest";
import { decodeBase64, normalizePaste } from "./base64";

describe("decodeBase64", () => {
  it("restores raw UTF-8 bytes, including sequences split across chunks", () => {
    const euro = new TextEncoder().encode("€");
    // A three-byte UTF-8 sequence split into 1 + 2 byte chunks, as a PTY read can do.
    const first = btoa(String.fromCharCode(euro[0]!));
    const rest = btoa(String.fromCharCode(euro[1]!, euro[2]!));
    expect(Array.from(decodeBase64(first))).toEqual([euro[0]]);
    expect(Array.from(decodeBase64(rest))).toEqual([euro[1], euro[2]]);
    const hello = new TextEncoder().encode("héllo ✓");
    let binary = "";
    for (const byte of hello) binary += String.fromCharCode(byte);
    expect(new TextDecoder().decode(decodeBase64(btoa(binary)))).toBe("héllo ✓");
  });

  it("handles binary bytes above 0x7f", () => {
    expect(Array.from(decodeBase64(btoa(String.fromCharCode(0, 27, 255))))).toEqual([0, 27, 255]);
  });
});

describe("normalizePaste", () => {
  it("unifies CRLF and CR to LF and strips NUL", () => {
    expect(normalizePaste("a\r\nb\rc\n")).toBe("a\nb\nc\n");
    expect(normalizePaste("a\0b")).toBe("ab");
    expect(normalizePaste("line 1\r\nline 2\r\nline 3")).toBe("line 1\nline 2\nline 3");
  });
});
