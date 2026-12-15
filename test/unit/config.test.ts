import { describe, expect, it } from "vitest";
import { resolveWidgetConfig, sanitizeSignupUrl, type WidgetConfig } from "../../src/core/config";
import { DEFAULT_HIVE_RPC_ENDPOINTS } from "../../src/rpc/client";

function configWith(attrs: Record<string, string>): WidgetConfig {
  const el = document.createElement("hive-qus");
  el.setAttribute("author", "myblog");
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return resolveWidgetConfig(el, null, document, window);
}

describe("C-1: min-rep clamping", () => {
  it.each([
    ["-9999", 0],
    ["-1", 0],
    ["0", 0],
    ["25", 25],
    ["100", 100],
    ["150", 100],
  ])("clamps min-rep=%s to %i", (raw, expected) => {
    expect(configWith({ "min-rep": raw }).minRep).toBe(expected);
  });

  it("falls back to the default 25 for non-finite values", () => {
    expect(configWith({ "min-rep": "NaN" }).minRep).toBe(25);
    expect(configWith({ "min-rep": "Infinity" }).minRep).toBe(25);
    expect(configWith({ "min-rep": "not-a-number" }).minRep).toBe(25);
  });

  it("uses the default 25 when min-rep is omitted", () => {
    expect(configWith({}).minRep).toBe(25);
  });
});

describe("C-2: rpc endpoint validation at config parse time", () => {
  it("drops non-http(s) schemes", () => {
    const cfg = configWith({ rpc: "rpc://bad,https://ok.example" });
    expect(cfg.rpc).toEqual(["https://ok.example"]);
  });

  it("drops javascript: and other malformed entries", () => {
    const cfg = configWith({ rpc: "javascript:alert(1),https://ok.example" });
    expect(cfg.rpc).toEqual(["https://ok.example"]);
  });

  it("keeps a valid https list intact", () => {
    const cfg = configWith({ rpc: "https://a.example,https://b.example" });
    expect(cfg.rpc).toEqual(["https://a.example", "https://b.example"]);
  });

  it("falls back to the defaults when every entry is invalid", () => {
    const cfg = configWith({ rpc: "rpc://bad,javascript:x" });
    expect(cfg.rpc).toEqual([...DEFAULT_HIVE_RPC_ENDPOINTS]);
  });

  it("uses the defaults when rpc is omitted", () => {
    expect(configWith({}).rpc).toEqual([...DEFAULT_HIVE_RPC_ENDPOINTS]);
  });
});

describe("PATCH-OPT-003: sanitizeSignupUrl", () => {
  it("accepts https URLs", () => {
    expect(sanitizeSignupUrl("https://hive.io/join/")).toBe("https://hive.io/join/");
  });

  it("rejects plain http except localhost/127.0.0.1 (v1.1.2 https-only)", () => {
    expect(sanitizeSignupUrl("http://example.com/signup")).toBe("");
    expect(sanitizeSignupUrl("HTTP://example.com/signup")).toBe("");
    expect(sanitizeSignupUrl("http://localhost:3000/signup")).toBe("http://localhost:3000/signup");
    expect(sanitizeSignupUrl("http://127.0.0.1:8080/")).toBe("http://127.0.0.1:8080/");
  });

  it.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "//evil.example/join",
    "ftp://example.com/join",
    "",
    "   ",
    "https://ok.example/\u0000evil",
  ])("rejects unsafe or empty value %j", (bad) => {
    expect(sanitizeSignupUrl(bad)).toBe("");
  });

  it("is opt-in: omitted signup-url yields an empty string", () => {
    expect(configWith({}).signupUrl).toBe("");
  });

  it("passes a valid signup-url through the config", () => {
    expect(configWith({ "signup-url": "https://hive.io/join/" }).signupUrl).toBe(
      "https://hive.io/join/"
    );
  });

  it("silently drops an invalid signup-url from the config", () => {
    expect(configWith({ "signup-url": "javascript:alert(1)" }).signupUrl).toBe("");
  });
});

describe("A-1: sanitizeSignupUrl rejects embedded credentials", () => {
  it.each([
    "https://user:pass@evil.example/join",
    "https://hive.io@evil.example/join",
  ])("rejects %s", (bad) => {
    expect(sanitizeSignupUrl(bad)).toBe("");
  });
});
