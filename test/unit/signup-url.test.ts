import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { h } from "preact";
import { AuthModal } from "../../src/ui/AuthModal";
import type { HiveSignerAdapter } from "../../src/auth/types";

function fakeAdapter(available: boolean): HiveSignerAdapter {
  return {
    id: "keychain",
    label: "Hive Keychain",
    isAvailable: () => available,
    connect: async () => ({ username: "alice", provider: "keychain", expiresAt: Date.now() + 60_000 }),
    broadcastPosting: async () => ({ txId: "t", provider: "keychain" }),
  };
}

describe("AuthModal: opt-in signup link (PATCH-OPT-003)", () => {
  let host: HTMLElement | null = null;

  afterEach(() => {
    if (host) {
      render(null, host);
      host.remove();
      host = null;
    }
    vi.restoreAllMocks();
  });

  function mount(signupUrl?: string): HTMLElement {
    const el = document.createElement("div");
    document.body.appendChild(el);
    host = el;
    render(
      h(AuthModal, {
        providers: [fakeAdapter(true)],
        hasHost: "wss://hive-auth.arcange.eu",
        onSuccess: () => undefined,
        onClose: () => undefined,
        ...(signupUrl === undefined ? {} : { signupUrl }),
      }),
      el
    );
    return el;
  }

  it("renders no signup row when signupUrl is absent", () => {
    const el = mount();
    expect(el.querySelector(".hq-signup-row")).toBeNull();
  });

  it("renders no signup row when signupUrl is an empty string", () => {
    const el = mount("");
    expect(el.querySelector(".hq-signup-row")).toBeNull();
  });

  it("renders the link with target=_blank and rel=noopener noreferrer", () => {
    const el = mount("https://hive.io/join/");
    const row = el.querySelector(".hq-signup-row");
    expect(row).not.toBeNull();
    const link = row?.querySelector("a.hq-signup-link");
    expect(link).not.toBeNull();
    expect(link?.getAttribute("href")).toBe("https://hive.io/join/");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("never renders a javascript: URL (defence in depth at the render layer)", () => {
    // The config layer strips these, but the modal must also stay safe if a
    // caller passes one directly.
    const el = mount("javascript:alert(1)");
    const link = el.querySelector("a.hq-signup-link");
    // Either no row at all, or a row whose href is not the javascript: scheme.
    expect(link?.getAttribute("href") ?? "").not.toContain("javascript:");
  });
});
