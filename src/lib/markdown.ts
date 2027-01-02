import { marked, type Renderer, type Tokens } from "marked";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

function renderer(): Renderer {
  const instance = new marked.Renderer();
  // Notes are self-authored, but raw HTML must never become live DOM in a
  // WebView with IPC access: show it as text instead.
  instance.html = (token: Tokens.HTML | Tokens.Tag) => escapeHtml(token.text);
  instance.link = (token: Tokens.Link) =>
    `<a href="${escapeHtml(token.href)}" rel="noreferrer noopener" target="_blank">${token.text}</a>`;
  instance.image = (token: Tokens.Image) =>
    `<span class="markdown-image">[image: ${escapeHtml(token.text || token.href)}]</span>`;
  return instance;
}

/** Renders Markdown to sanitized HTML for the note preview. */
export function renderMarkdown(source: string): string {
  const html = marked.parse(source.replace(/\r\n?/g, "\n"), {
    async: false,
    gfm: true,
    breaks: false,
    renderer: renderer(),
  });
  return typeof html === "string" ? html : "";
}
