import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { App } from "../../src/ui/App";
import type { WidgetConfig } from "../../src/core/config";

const CONFIG: WidgetConfig = {
  author: "mypathtofire2",
  permlink: "hq-demo-12345678",
  containerPermlink: "hivequs-container-2026",
  canonicalUrl: "https://example.com/demo",
  community: "",
  rpc: ["https://mock.rpc"],
  avatars: "initials",
  avatarProxy: "",
  enableVotes: false,
  minRep: 25,
  sort: "oldest",
  theme: "dark",
  lazy: "immediate",
  permlinkPrefix: "hq",
  allowHttpCanonical: false,
  hasHost: "wss://hive-auth.arcange.eu",
  signupUrl: "",  // OPT-003: absent = render nothing
};

const ANCHOR = {
  author: "mypathtofire2",
  permlink: "hq-demo-12345678",
  parent_author: "mypathtofire2",
  parent_permlink: "hivequs-container-2026",
  body: "",
  created: "2026-12-11T10:00:00",
  depth: 0,
  children: 0,
  author_reputation: 70,
};

async function seedOwnerSession(): Promise<void> {
  const { getRegisteredSigners } = await import("../../src/auth/providers");
  // Resolve the adapter set once so the id exists for the session record.
  getRegisteredSigners();
  window.sessionStorage.setItem(
    "hivequs:session",
    JSON.stringify({
      username: "mypathtofire2",
      provider: "keychain",
      expiresAt: Date.now() + 3_600_000,
    })
  );
}

describe("App: rejected broadcast leaves UI clean (T-1 integration)", () => {
  let host: HTMLElement | null = null;
  let cleanup: (() => void) | null = null;

  afterEach(() => {
    if (cleanup) cleanup();
    if (host) host.remove();
    host = null;
    cleanup = null;
    delete window.hive_keychain;
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  function mount(): HTMLElement {
    const el = document.createElement("div");
    document.body.appendChild(el);
    host = el;
    render(<App config={CONFIG} activated={true} />, el);
    cleanup = () => render(null, el);
    return el;
  }

  it("rejected wallet broadcast: composer intact, no optimistic comment, no cooldown, error surfaced (pins S-1)", { timeout: 15_000 }, async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      let method = "";
      const rawInit = init as { body?: string } | undefined;
      const rawBody = typeof rawInit?.body === "string" ? rawInit.body : "{}";
      try {
        const parsed = JSON.parse(rawBody) as { method?: string };
        method = typeof parsed.method === "string" ? parsed.method : "";
      } catch {
        method = "";
      }
      if (method === "bridge.get_discussion") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { [`mypathtofire2/${CONFIG.permlink}`]: ANCHOR },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, result: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    window.hive_keychain = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: (r: { success?: boolean; message?: string; error?: unknown; result?: unknown; data?: { id?: string } }) => void
      ): void {
        cb?.({ error: "user rejected" });
      },
    };
    await seedOwnerSession();

    mount();
    // Loaded state: anchor renders with zero replies.
    await vi.waitFor(
      () => {
        expect(host?.querySelector("textarea")).toBeTruthy();
      },
      { timeout: 5000 }
    );
    const titleBefore = host?.querySelector(".hq-title")?.textContent ?? "";
    expect(titleBefore).toBe("0 Comments");

    const textarea = host?.querySelector("textarea") as HTMLTextAreaElement;
    textarea.value = "this reply must NOT appear after a rejected broadcast";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));

    // Flush Preact re-render so the body state is up to date before submitting.
    await new Promise((r) => setTimeout(r, 50));

    const postForm = host?.querySelector("form");
    expect(postForm).toBeTruthy();
    postForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

    // Composer catches the rejection inline; body preserved, no cooldown start.
    await vi.waitFor(
      () => {
        expect(host?.querySelector(".hq-inline-error")?.textContent ?? "").toContain("cancelled");
      },
      { timeout: 5000 }
    );
    expect(host?.querySelector(".hq-title")?.textContent).toBe("0 Comments");
    expect(host?.querySelector(".hq-composer")?.textContent ?? "").not.toContain(
      "Wait "
    );
    // No optimistic node was inserted for the failed reply.
    expect(host?.textContent ?? "").not.toContain(
      "this reply must NOT appear after a rejected broadcast"
    );
  });

  it("owner on an uninitialized page sees Initialize Thread; non-owner does not (1.6)", { timeout: 15_000 }, async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32602, message: "Post does not exist" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    // Signed-in non-owner: notice, no init button.
    window.sessionStorage.setItem(
      "hivequs:session",
      JSON.stringify({
        username: "somevisitor",
        provider: "keychain",
        expiresAt: Date.now() + 3_600_000,
      })
    );
    mount();
    await vi.waitFor(() => {
      expect(host?.textContent ?? "").toContain("not initialized");
    });
    expect(
      Array.from(host?.querySelectorAll("button") ?? []).some(
        (b) => b.textContent === "Initialize Thread"
      )
    ).toBe(false);

    // Signed-in owner: the init button appears.
    window.sessionStorage.setItem(
      "hivequs:session",
      JSON.stringify({
        username: "mypathtofire2",
        provider: "keychain",
        expiresAt: Date.now() + 3_600_000,
      })
    );
    mount();
    await vi.waitFor(() => {
      expect(
        Array.from(host?.querySelectorAll("button") ?? []).some(
          (b) => b.textContent === "Initialize Thread"
        )
      ).toBe(true);
    });

    // Signed-out visitor: neither notice variant offers the button.
    window.sessionStorage.clear();
    mount();
    await vi.waitFor(() => {
      expect(host?.textContent ?? "").toContain("not initialized");
    });
    expect(
      Array.from(host?.querySelectorAll("button") ?? []).some(
        (b) => b.textContent === "Initialize Thread"
      )
    ).toBe(false);
  });
});
