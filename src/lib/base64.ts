/**
 * Decodes a base64 string produced by the Rust backend into raw bytes.
 * xterm.js accepts Uint8Array so UTF-8 sequences split across PTY reads are
 * decoded by xterm's own streaming decoder instead of being corrupted here.
 */
export function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Normalises clipboard text before handing it to xterm.paste(). Newlines are
 * unified to LF and NUL bytes are removed so a multi-line paste cannot break
 * the terminal parser. Bracketed paste itself is handled by xterm.paste().
 */
export function normalizePaste(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\0/g, "");
}
