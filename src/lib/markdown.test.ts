import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  it("renders headings, emphasis, lists, code and quotes", () => {
    const html = renderMarkdown("# Plan\n\n**bold** and `code`\n\n- one\n- two\n\n> note\n\n```js\nlet x = 1;\n```");
    expect(html).toContain("<h1>Plan</h1>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain("<blockquote>");
    expect(html).toContain("language-js");
  });

  it("escapes raw HTML instead of inserting it into the DOM", () => {
    const html = renderMarkdown("hello <script>alert(1)</script> <b>bold</b>");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("renders links with safe attributes and no raw images", () => {
    const html = renderMarkdown("[site](https://example.com/?a=\"><x) ![alt](https://example.com/img.png)");
    expect(html).toContain('href="https://example.com/?a=&quot;&gt;&lt;x"');
    expect(html).toContain('rel="noreferrer noopener"');
    expect(html).not.toContain("<img");
    expect(html).toContain("[image: alt]");
  });

  it("handles CRLF and empty input", () => {
    expect(renderMarkdown("")).toBe("");
    expect(renderMarkdown("# A\r\n\r\ntext")).toContain("<h1>A</h1>");
  });
});
