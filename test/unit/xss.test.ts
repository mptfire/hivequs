import { h, render } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_MARKDOWN_CHARS, renderCommentMarkdown, sanitizeHttpUrl } from "../../src/core/markdown";

const ALLOWED_TAGS = new Set([
  "DIV",
  "P",
  "BR",
  "STRONG",
  "EM",
  "DEL",
  "CODE",
  "PRE",
  "BLOCKQUOTE",
  "UL",
  "OL",
  "LI",
  "HR",
  "A",
]);

const FORBIDDEN_TAGS = ["script", "iframe", "img", "svg", "style", "object", "embed", "form", "input", "link", "meta"];

let host: HTMLDivElement | null = null;

function mountMarkdown(md: string): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  render(h("div", null, renderCommentMarkdown(md)), host);
  return host;
}

function assertDomIsStrictlySafe(container: HTMLElement): void {
  for (const tag of FORBIDDEN_TAGS) {
    expect(container.querySelectorAll(tag).length, `Found forbidden <${tag}>`).toBe(0);
  }

  const allElements = container.querySelectorAll("*");
  for (const el of allElements) {
    expect(ALLOWED_TAGS.has(el.tagName), `Disallowed tag <${el.tagName}>`).toBe(true);

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      expect(name.startsWith("on"), `Inline handler attribute ${name} found`).toBe(false);
      expect(name, "Inline style attribute found").not.toBe("style");
    }

    if (el.tagName === "A") {
      const href = el.getAttribute("href") ?? "";
      expect(href).toMatch(/^https?:\/\//);
      expect(el.getAttribute("target")).toBe("_blank");
      expect(el.getAttribute("rel")).toBe("noopener noreferrer ugc");
    }
  }
}

afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = null;
  }
});

describe("sanitizeHttpUrl", () => {
  it.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "//evil.example/phish",
    "ftp://files.example.com/a",
    "",
    "   ",
  ])("blocks unsafe URL: %s", (badUrl) => {
    expect(sanitizeHttpUrl(badUrl)).toBeNull();
  });

  it("permits valid http and https URLs", () => {
    expect(sanitizeHttpUrl("https://peakd.com/@hiveio/post")).toBe("https://peakd.com/@hiveio/post");
    expect(sanitizeHttpUrl("http://example.com/a?b=1")).toBe("http://example.com/a?b=1");
  });
});

describe("renderCommentMarkdown XSS & abuse regression suite", () => {
  const xssPayloads = [
    `<script>alert("xss")</script>`,
    `<ScRiPt src="https://evil.test/x.js"></ScRiPt>`,
    `<img src=x onerror=alert(1)>`,
    `<svg/onload=alert(1)>`,
    `<iframe src="javascript:alert(1)"></iframe>`,
    `<details open ontoggle="alert(1)">hi</details>`,
    `<a href="javascript:alert(1)" onclick="alert(2)">click</a>`,
    `<style>body { display: none; }</style>`,
    `[click me](javascript:alert(1))`,
    `[click me](JAVASCRIPT:alert(1))`,
    `[click me](java\tscript:alert(1))`,
    `[click me](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)`,
    `[click me](vbscript:msgbox(1))`,
    `[click me](file:///etc/passwd)`,
    `[click me](//evil.example/payload)`,
    `[title attr breakout](https://example.com "onmouseover=alert(1)")`,
    `[nested **bold** link](javascript:alert(1))`,
    `![xss img](javascript:alert(1))`,
    `![tracking pixel](https://tracker.example/pixel.gif)`,
    `> <img src=x onerror=alert(1)>`,
    `- <svg onload=alert(1)>`,
    "```\n<script>alert(1)</script>\n```",
  ];

  it.each(xssPayloads)("neutralizes payload without executing or emitting unsafe DOM: %s", (payload) => {
    const root = mountMarkdown(payload);
    assertDomIsStrictlySafe(root);
  });

  it("renders external markdown images as clickable link chips instead of <img> tags", () => {
    const root = mountMarkdown("Look: ![Chart](https://cdn.example.com/chart.png)");
    assertDomIsStrictlySafe(root);
    const link = root.querySelector("a.hq-img-link");
    expect(link).not.toBeNull();
    expect(link?.getAttribute("href")).toBe("https://cdn.example.com/chart.png");
    expect(link?.textContent).toBe("[Image: Chart]");
  });

  it("preserves safe markdown formatting and underscores inside identifiers", () => {
    const root = mountMarkdown(
      "Hello **world** and _italic_ with snake_case_var and `code` plus https://hive.io/."
    );
    assertDomIsStrictlySafe(root);
    expect(root.querySelector("strong")?.textContent).toBe("world");
    expect(root.querySelector("em")?.textContent).toBe("italic");
    expect(root.querySelector("code")?.textContent).toBe("code");
    expect(root.textContent).toContain("snake_case_var");
    expect(root.querySelector("a")?.getAttribute("href")).toBe("https://hive.io/");
  });

  it("caps deeply nested blockquotes without stack overflow", () => {
    const deep = `${"> ".repeat(500)}deep text`;
    const root = mountMarkdown(deep);
    assertDomIsStrictlySafe(root);
    expect(root.querySelectorAll("blockquote").length).toBeLessThanOrEqual(4);
    expect(root.textContent).toContain("deep text");
  });

  it("scans pathological 32 KB delimiter runs in linear time (H1)", () => {
    const stress = "[".repeat(11000) + "*".repeat(11000) + "`".repeat(11000);
    const start = performance.now();
    const root = mountMarkdown(stress);
    const elapsed = performance.now() - start;

    assertDomIsStrictlySafe(root);
    expect(root.querySelector(".hq-truncated")).not.toBeNull();
    // Generous smoke bound: a quadratic scan of 32 KB would take seconds.
    expect(elapsed).toBeLessThan(1000);
  });

  it("caps bracket lookahead: 32000 unmatched [ followed by ]( stays O(n) (PATCH-AUDIT-002 #4)", () => {
    const crafted = "[".repeat(32_000) + "](";
    const start = performance.now();
    const root = mountMarkdown(crafted);
    const elapsed = performance.now() - start;

    assertDomIsStrictlySafe(root);
    // Absolute bound is the real invariant: renderCommentMarkdown truncates to
    // MAX_MARKDOWN_CHARS (32_768), so no input can exceed that scan window —
    // one pass with a 512-char lookahead is tens of ms, while a quadratic scan
    // of the same window takes seconds. (A ratio check was tried and dropped:
    // JIT warm-up skews ms-scale timings into false failures.)
    expect(elapsed).toBeLessThan(1000);
  });

  it("truncates 64 KB payloads and stays immune to pathological ReDoS patterns", () => {
    const huge = "a".repeat(MAX_MARKDOWN_CHARS * 2);
    const startHuge = performance.now();
    const rootHuge = mountMarkdown(huge);
    const elapsedHuge = performance.now() - startHuge;

    assertDomIsStrictlySafe(rootHuge);
    expect(rootHuge.querySelector(".hq-truncated")).not.toBeNull();
    expect(elapsedHuge).toBeLessThan(1000);

    const evilRepeat = `${"[".repeat(4000)}${"*".repeat(4000)}${"(".repeat(4000)}`;
    const startRepeat = performance.now();
    const rootRepeat = mountMarkdown(evilRepeat);
    const elapsedRepeat = performance.now() - startRepeat;

    assertDomIsStrictlySafe(rootRepeat);
    expect(elapsedRepeat).toBeLessThan(1000);
  });
});

describe("A-1: URL userinfo rejected (comment phishing)", () => {
  it.each([
    "https://user:pass@evil.example/x",
    "https://peakd.com@evil.example/x",
    "https://user@evil.example/x",
    "http://a:b@evil.example/",
  ])("sanitizeHttpUrl rejects embedded credentials: %s", (bad) => {
    expect(sanitizeHttpUrl(bad)).toBeNull();
  });

  it("does not render a credentialed link from comment markdown", () => {
    const root = mountMarkdown("[PeakD](https://peakd.com@evil.example/x)");
    assertDomIsStrictlySafe(root);
    const link = root.querySelector("a");
    // The unsafe URL is dropped: either no anchor, or one with a safe href.
    const href = link?.getAttribute("href") ?? "";
    expect(href).not.toContain("evil.example");
  });
});
