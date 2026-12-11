import { afterEach, describe, expect, it } from "vitest";
import {
  canonicalizeUrl,
  deriveArticlePermlink,
  sha256Hex,
  sha256HexFallback,
  slugifyPathname,
} from "../../src/shared/canonical";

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

describe("SHA-256 fallback: FIPS 180-4 vectors and byte-parity with crypto.subtle", () => {
  const realCrypto = globalThis.crypto;

  const FIPS_VECTORS: ReadonlyArray<readonly [string, string]> = [
    // FIPS 180-4 / NIST CAVP known answers
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    [
      "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    ],
    [
      "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
      "cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1",
    ],
  ];

  it.each(FIPS_VECTORS)("matches the published digest for %j", (input, expected) => {
    expect(sha256HexFallback(input)).toBe(expected);
  });

  it("handles the 55/56/63/64/65-byte padding boundaries identically to crypto.subtle", async () => {
    // 55 -> fits in one block with the 0x80 + length; 56 -> forces a second
    // block; 63/64/65 straddle the block edge.
    for (const len of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 128, 129]) {
      const input = "a".repeat(len);
      expect(sha256HexFallback(input)).toBe(await sha256Hex(input));
    }
  });

  it("matches crypto.subtle for multi-byte UTF-8 and long inputs", async () => {
    const inputs = [
      "café",
      "/цена",
      "/posts/2026/Hello_World/",
      "emoji 🚀🔥",
      "ü".repeat(200),
      `https://example.com/${"x".repeat(1000)}`,
    ];
    for (const input of inputs) {
      expect(sha256HexFallback(input)).toBe(await sha256Hex(input));
    }
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "crypto", { value: realCrypto, configurable: true });
  });

  it("derives the SAME permlink with and without crypto.subtle", async () => {
    const urls = [
      "https://example.com/posts/2026/Hello_World/",
      "https://example.com/",
      "https://example.com/a/b/c?x=1#frag",
      "https://example.com/café/цена/?q=1",
    ];
    const withSubtle = await Promise.all(urls.map((u) => deriveArticlePermlink(u)));

    Object.defineProperty(globalThis, "crypto", {
      value: { getRandomValues: realCrypto.getRandomValues.bind(realCrypto) },
      configurable: true,
    });
    const withoutSubtle = await Promise.all(urls.map((u) => deriveArticlePermlink(u)));

    expect(withoutSubtle.map((r) => r.permlink)).toEqual(withSubtle.map((r) => r.permlink));
    expect(withoutSubtle.map((r) => r.canonicalUrl)).toEqual(withSubtle.map((r) => r.canonicalUrl));
  });

  it("does not throw when crypto.subtle is missing (regression: 'reading digest')", async () => {
    Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
    const result = await deriveArticlePermlink("https://example.com/regression");
    expect(result.permlink).toMatch(/^hq-regression-[0-9a-f]{8}$/);
  });
});
