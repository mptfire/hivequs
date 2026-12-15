import { describe, expect, it } from "vitest";
import { escapeMarkdownLinkLabel, escapeMarkdownUrl } from "../../src/shared/markdownEscape";
import { buildAnchorInitOperations } from "../../src/auth/operations";

describe("escapeMarkdownLinkLabel", () => {
  it("escapes markdown-significant characters", () => {
    expect(escapeMarkdownLinkLabel("Hello [World] (Test)")).toBe(
      "Hello \\[World\\] \\(Test\\)"
    );
  });

  it("collapses whitespace and clamps to 200 chars", () => {
    const long = "a".repeat(300);
    expect(escapeMarkdownLinkLabel(long).length).toBe(200);
  });
});

describe("escapeMarkdownUrl (O-4)", () => {
  it("percent-encodes parens, brackets, angle brackets, and spaces", () => {
    expect(escapeMarkdownUrl("https://example.com/a (b)")).toBe(
      "https://example.com/a%20%28b%29"
    );
    expect(escapeMarkdownUrl("https://example.com/x[1]")).toBe(
      "https://example.com/x%5B1%5D"
    );
    expect(escapeMarkdownUrl("https://example.com/<redirect>")).toBe(
      "https://example.com/%3Credirect%3E"
    );
    expect(escapeMarkdownUrl("https://example.com/a b/c")).toBe(
      "https://example.com/a%20b/c"
    );
  });

  it("passes clean URLs through unchanged", () => {
    expect(escapeMarkdownUrl("https://example.com/posts/hello-world")).toBe(
      "https://example.com/posts/hello-world"
    );
  });

  it("preserves existing percent-encodings (no double-encoding)", () => {
    const url = "https://example.com/caf%C3%A9";
    expect(escapeMarkdownUrl(url)).toBe(url);
  });
});

describe("anchor-body URL escaping (O-4 integration)", () => {
  it("builds anchor init with escaped URL in the markdown link", () => {
    const ops = buildAnchorInitOperations({
      author: "myblog",
      containerPermlink: "hivequs-container-2026",
      articlePermlink: "hq-test-12345678",
      canonicalUrl: "https://example.com/posts/my (article)",
      pageTitle: "My Article",
    });
    const commentOp = (ops[0] as unknown as [{ body: string }, ...unknown[]])[1] as { body: string };
    const body = commentOp.body;
    // The markdown LINK destination uses the escaped URL;
    // the backticked canonical URL line stays raw (code span = no escaping).
    expect(body).toContain("](https://example.com/posts/my%20%28article%29)");
    expect(body).toContain("my (article)"); // backticked raw URL is still present
  });
});

describe("A-2: control chars and bidi overrides", () => {
  it("strips NUL and bidi overrides from labels", () => {
    const out = escapeMarkdownLinkLabel("a\u0000b\u202Ec");
    expect(out).not.toContain("\u0000");
    expect(out).not.toContain("\u202E");
    expect(out).toContain("a");
    expect(out).toContain("c");
  });

  it("strips NUL and bidi overrides from URLs", () => {
    const out = escapeMarkdownUrl("https://example.com/a\u0000b\u202Ec");
    expect(out).not.toContain("\u0000");
    expect(out).not.toContain("\u202E");
    expect(out).toBe("https://example.com/abc");
  });

  it("uses UTF-8 percent-encoding for non-ASCII, never UTF-16 hex", () => {
    // NBSP is Markdown-unsafe whitespace; must become %C2%A0 (UTF-8), not %00A0.
    expect(escapeMarkdownUrl("a\u00a0b")).toBe("a%C2%A0b");
    expect(escapeMarkdownUrl("a\u00a0b")).not.toContain("%00A0");
  });

  it("escapes an empty title using the URL fallback in anchor bodies", () => {
    const ops = buildAnchorInitOperations({
      author: "myblog",
      containerPermlink: "hivequs-container-2026",
      articlePermlink: "hq-x-12345678",
      canonicalUrl: "https://example.com/posts/with[brackets]",
      pageTitle: "",
    });
    const commentOp = (ops[0] as unknown as [{ body: string }, ...unknown[]])[1] as { body: string };
    // The label must be escaped, so the [brackets] in the URL cannot break it.
    expect(commentOp.body).toContain("\\[brackets\\]");
  });
});
