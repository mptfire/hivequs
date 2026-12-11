import { describe, expect, it } from "vitest";
import { canonicalizeUrl, deriveArticlePermlink, slugifyPathname } from "../../src/shared/canonical";

describe("canonicalizeUrl", () => {
  it("normalizes scheme, host casing, default ports, query strings, fragments, and trailing slashes", () => {
    expect(canonicalizeUrl("http://Example.COM:80/posts/Hello//World/?utm_source=x#comments")).toBe(
      "https://example.com/posts/Hello/World"
    );
    expect(canonicalizeUrl("https://EXAMPLE.COM:443/")).toBe("https://example.com/");
  });

  it("preserves non-default ports and optional http scheme", () => {
    expect(canonicalizeUrl("http://localhost:8080/blog/post-1/", { allowHttp: true })).toBe(
      "http://localhost:8080/blog/post-1"
    );
  });

  it("rejects non-HTTP(S) schemes", () => {
    expect(() => canonicalizeUrl("javascript:alert(1)")).toThrow(/Unsupported URL protocol/);
    expect(() => canonicalizeUrl("file:///etc/passwd")).toThrow(/Unsupported URL protocol/);
    expect(() => canonicalizeUrl("not-a-url")).toThrow(/Invalid canonical URL/);
  });
});

describe("slugifyPathname", () => {
  it("falls back to root for slash-only or symbol-only paths", () => {
    expect(slugifyPathname("/")).toBe("root");
    expect(slugifyPathname("/---/!!!/")).toBe("root");
  });

  it("strips diacritics and caps slug at 40 chars without trailing hyphens", () => {
    expect(slugifyPathname("/über-café/2026/")).toBe("uber-cafe-2026");
    const longSlug = slugifyPathname(
      "/posts/this-is-a-very-long-blog-article-slug-that-must-truncate-cleanly"
    );
    expect(longSlug.length).toBeLessThanOrEqual(40);
    expect(longSlug.endsWith("-")).toBe(false);
  });
});

describe("deriveArticlePermlink", () => {
  it("produces identical Hive-valid permlinks across equivalent URL variants", async () => {
    const a = await deriveArticlePermlink("https://example.com/posts/2026/Hello_World/");
    const b = await deriveArticlePermlink("http://EXAMPLE.COM:80/posts/2026/Hello_World?ref=rss#top");

    expect(a).toEqual(b);
    expect(a.permlink).toMatch(/^hq-posts-2026-hello-world-[0-9a-f]{8}$/);
    expect(a.permlink.length).toBeLessThanOrEqual(52);
  });

  it("distinguishes URLs whose slugs truncate identically", async () => {
    const shared = "https://example.com/posts/a-very-long-identical-prefix-for-collision-test";
    const first = await deriveArticlePermlink(`${shared}-part-1`);
    const second = await deriveArticlePermlink(`${shared}-part-2`);

    expect(first.permlink).not.toBe(second.permlink);
  });
});
