import { describe, expect, it } from "vitest";
import { h, render } from "preact";
import { Avatar, buildAvatarUrl } from "../../src/ui/CommentItem";

describe("buildAvatarUrl proxy-prefix allowlist (PATCH-AUDIT-002 #2)", () => {
  it("accepts same-origin paths and absolute http(s) prefixes", () => {
    expect(buildAvatarUrl("alice", "proxy", "/avatar/")).toBe("/avatar/alice");
    expect(buildAvatarUrl("alice", "proxy", "/avatar")).toBe("/avatar/alice");
    expect(buildAvatarUrl("bob", "proxy", "https://cdn.example.com/av")).toBe(
      "https://cdn.example.com/av/bob"
    );
    expect(buildAvatarUrl("bob", "proxy", "http://cdn.example.com/av/")).toBe(
      "http://cdn.example.com/av/bob"
    );
  });

  it.each([
    "//evil.example/avatar/",
    "//evil.example",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "ftp://cdn.example.com/av/",
    "",
  ])("rejects protocol-relative and non-http(s) prefixes: %s", (prefix) => {
    expect(buildAvatarUrl("alice", "proxy", prefix)).toBeNull();
  });

  it("falls back to initials rendering when the proxy prefix is rejected", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(
      h(Avatar, { author: "alice", mode: "proxy", proxyPrefix: "//evil.example/avatar/" }),
      host
    );

    expect(host.querySelector("img")).toBeNull();
    const initials = host.querySelector(".hq-avatar-initials");
    expect(initials).not.toBeNull();
    expect(initials?.textContent).toBe("AL");

    render(null, host);
    host.remove();
  });

  it("keeps hive and initials modes intact", () => {
    expect(buildAvatarUrl("alice", "hive", "")).toBe(
      "https://images.hive.blog/u/alice/avatar/small"
    );
    expect(buildAvatarUrl("alice", "initials", "/avatar/")).toBeNull();
  });
});
