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
