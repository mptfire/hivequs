import { describe, expect, it } from "vitest";
import { buildAnchorInitOperations } from "../../src/auth/operations";
import { escapeMarkdownLinkLabel } from "../../src/shared/markdownEscape";

describe("escapeMarkdownLinkLabel", () => {
  it("backslash-escapes label-breaking and structure-introducing characters", () => {
    expect(escapeMarkdownLinkLabel("Post: A [great] thing (v2)")).toBe(
      "Post: A \\[great\\] thing \\(v2\\)"
    );
    expect(escapeMarkdownLinkLabel("back\\slash")).toBe("back\\\\slash");
    expect(escapeMarkdownLinkLabel("<script>")).toBe("\\<script\\>");
  });

  it("prevents link-label breakout from hostile feed titles", () => {
    // Title attempting to close the label early and open a javascript: link.
    const hostile = "Click](javascript:alert(1)) [x](https://a)";
    const escaped = escapeMarkdownLinkLabel(hostile);
    expect(escaped).toBe("Click\\]\\(javascript:alert\\(1\\)\\) \\[x\\]\\(https://a\\)");
    expect(escaped).not.toContain("](javascript:");
  });

  it("collapses whitespace and clamps length", () => {
    const long = `${"a".repeat(195)} b`;
    const escaped = escapeMarkdownLinkLabel(long);
    expect(escaped.endsWith("b")).toBe(true);

    const truncated = escapeMarkdownLinkLabel("a".repeat(300));
    expect(truncated.length).toBe(200);
  });
});

describe("buildAnchorInitOperations title escaping", () => {
  it("escapes Markdown metacharacters from the page title in the anchor body", () => {
    const ops = buildAnchorInitOperations({
      author: "myblog",
      containerPermlink: "hivequs-container-2026",
      articlePermlink: "hq-post-abcdef01",
      canonicalUrl: "https://example.com/posts/one",
      pageTitle: "My Post ](javascript:alert(1)) [evil",
    });

    const commentOp = ops[0];
    if (!commentOp || commentOp[0] !== "comment") {
      throw new Error("Expected the anchor comment operation at index 0.");
    }
    // The `[` and `](...)` wrapping the title belong to the Hivequs template;
    // every metacharacter INSIDE the title must be escaped literals.
    expect(commentOp[1].body).toContain(
      "**[My Post \\]\\(javascript:alert\\(1\\)\\) \\[evil](https://example.com/posts/one)**"
    );
    // json_metadata keeps the readable (clamped) title, JSON-encoded.
    const meta = JSON.parse(commentOp[1].json_metadata) as { hivequs?: { title?: string } };
    expect(meta.hivequs?.title).toBe("My Post ](javascript:alert(1)) [evil");
  });
});
