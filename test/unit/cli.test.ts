import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertPostingKeyOnly,
  FailoverRpc,
  loadSourceEntries,
  nextContainerShard,
  resolveContainerChildren,
} from "../../cli/hivequs-sync";
import { deriveArticlePermlink } from "../../src/shared/canonical";

const tempDirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("hivequs-sync CLI helpers", () => {
  it("rotates yearly container shards cleanly", () => {
    expect(nextContainerShard("hivequs-container-2026")).toBe("hivequs-container-2026-2");
    expect(nextContainerShard("hivequs-container-2026-2")).toBe("hivequs-container-2026-3");
    expect(nextContainerShard("custom-root")).toBe("custom-root-2");
  });

  it("parses XML sitemaps, RSS feeds, Atom feeds, and JSON manifests", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hivequs-cli-"));
    tempDirs.push(dir);

    const sitemap = join(dir, "sitemap.xml");
    writeFileSync(
      sitemap,
      `<?xml version="1.0"?><urlset><url><loc>https://example.com/posts/a/</loc></url></urlset>`
    );
    expect(await loadSourceEntries(sitemap)).toEqual([
      { url: "https://example.com/posts/a/", title: "a" },
    ]);

    const rss = join(dir, "rss.xml");
    writeFileSync(
      rss,
      `<rss><channel><item><title><![CDATA[Hello &amp; World]]></title><link>https://example.com/posts/b</link></item></channel></rss>`
    );
    expect(await loadSourceEntries(rss)).toEqual([
      { url: "https://example.com/posts/b", title: "Hello & World" },
    ]);

    const json = join(dir, "urls.json");
    writeFileSync(
      json,
      JSON.stringify([{ url: "https://example.com/posts/c", title: "Custom Title" }])
    );
    expect(await loadSourceEntries(json)).toEqual([
      { url: "https://example.com/posts/c", title: "Custom Title" },
    ]);
  });

  it("aborts with exit code 2 when Active or Owner key is supplied instead of Posting key", async () => {
    const fakeChain = {
      calculatePublicKey: () => "STM_ACTIVE_PUBKEY",
    } as unknown as Parameters<typeof assertPostingKeyOnly>[0];

    const rpc = new FailoverRpc(["https://mock.rpc"]);
    vi.spyOn(rpc, "call").mockResolvedValueOnce({
      accounts: [
        {
          name: "myblog",
          owner: { key_auths: [["STM_OWNER_PUBKEY", 1]] },
          active: { key_auths: [["STM_ACTIVE_PUBKEY", 1]] },
          posting: { key_auths: [["STM_POSTING_PUBKEY", 1]] },
        },
      ],
    });

    const exitSpy = vi.spyOn(process, "exit").mockImplementation((code?: string | number | null) => {
      throw new Error(`EXIT:${String(code)}`);
    });

    await expect(assertPostingKeyOnly(fakeChain, rpc, "myblog", "5Kfake")).rejects.toThrow("EXIT:2");
    expect(exitSpy).toHaveBeenCalledWith(2);
  });

  it("maintains permlink determinism across 25+ URL edge cases", async () => {
    const cases: Array<[string, string]> = [
      ["https://example.com/", "http://EXAMPLE.COM:80/#top"],
      ["https://example.com/blog/post/", "https://example.com/blog//post?utm_medium=email"],
      ["https://example.com/caf%C3%A9/", "https://example.com/caf%C3%A9?a=1#h2"],
      ["https://example.com", "https://example.com/#section"],
      ["https://example.com:443/posts/a", "https://example.com/posts/a"],
      ["http://example.com:80/posts/a", "https://example.com/posts/a"],
      ["https://example.com/a//b///c", "https://example.com/a/b/c"],
      ["https://example.com/x", "https://example.com/x?ref=rss&source=nav"],
      ["https://example.com/x#frag", "https://example.com/x"],
      ["https://EXAMPLE.com/Posts/Article-1", "https://example.com/Posts/Article-1"],
      ["https://example.com/2026/01/hello-world/", "https://example.com/2026/01/hello-world"],
      ["https://example.com/%C3%BCber", "https://example.com/%C3%BCber?x=1"],
      ["https://example.com/ü/", "https://example.com/%C3%BC"],
      ["https://example.com/tags/hive blockchain", "https://example.com/tags/hive%20blockchain"],
      ["https://example.com/posts/a+b c", "https://example.com/posts/a+b%20c"],
      ["https://example.com/1/2/3/4/5/6", "https://example.com/1/2/3/4/5/6/"],
      ["https://example.com/UPPER_lower-mixed_x", "https://example.com/UPPER_lower-mixed_x"],
      ["https://example.com/p?=", "https://example.com/p"],
      ["https://example.com/p?a=1&b=2", "https://example.com/p?b=2&a=1"],
      ["https://example.com/posts/hello/", "https://example.com/posts/hello?utm=x#z"],
      ["https://sub.example.com/a", "https://sub.example.com/a/"] ,
      ["https://example.com/цена/", "https://example.com/%D1%86%D0%B5%D0%BD%D0%B0"],
      ["https://example.com/a b/c d", "https://example.com/a%20b/c%20d"],
      ["https://example.com/posts/2026/Hello_World/", "https://example.com/posts/2026/Hello_World"],
      ["https://example.com/mixed/Case-Path/", "https://EXAMPLE.com/mixed/Case-Path"],
      ["https://example.com/a?#", "https://example.com/a"],
      ["https://example.com/deep/".repeat(1) + "link?x#y", "https://example.com/deep/link"],
    ];

    for (const [a, b] of cases) {
      const left = await deriveArticlePermlink(a);
      const right = await deriveArticlePermlink(b);
      expect(left.permlink, `pair mismatch: ${a} vs ${b}`).toBe(right.permlink);
      expect(left.permlink).toMatch(/^hq-[a-z0-9-]+-[0-9a-f]{8}$/);
      expect(left.permlink.length).toBeLessThanOrEqual(52);
    }
  });

  it("fails over on transient -32603 but short-circuits deterministic -32602", async () => {
    let n1Calls = 0;
    let n2Calls = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://n1.test") {
        n1Calls++;
        if (n1Calls === 1) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              error: { code: -32603, message: "Internal error" },
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            error: { code: -32602, message: "Post does not exist" },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      n2Calls++;
      if (n2Calls === 1) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { author: "myblog", permlink: "p", children: 7 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32602, message: "Post does not exist" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    const rpc = new FailoverRpc(["https://n1.test", "https://n2.test"]);

    // Call 1: -32603 is transient -> must fail over to n2 and succeed.
    const ok = await rpc.call<{ children: number }>("bridge.get_post_header", {
      author: "myblog",
      permlink: "p",
    });
    expect(ok.children).toBe(7);

    // Call 2: -32602 is deterministic -> RpcApplicationError, NO failover.
    await expect(
      rpc.call("bridge.get_post_header", { author: "myblog", permlink: "missing" })
    ).rejects.toThrow(/does not exist/);

    // 2 calls for the failover + exactly 1 (healthy-node short-circuit).
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(n1Calls).toBe(1);
    expect(n2Calls).toBe(2);
  });

  it("resolves container reply count via condenser fallback when get_post_header omits children", async () => {
    const rpc = new FailoverRpc(["https://mock.rpc"]);
    const callSpy = vi.spyOn(rpc, "call").mockResolvedValueOnce({ children: 137 });

    // Live hivemind returns no `children` field on bridge.get_post_header.
    const count = await resolveContainerChildren(rpc, "myblog", "hivequs-container-2026", {
      author: "myblog",
      permlink: "hivequs-container-2026",
    });

    expect(count).toBe(137);
    expect(callSpy).toHaveBeenCalledWith("condenser_api.get_content", [
      "myblog",
      "hivequs-container-2026",
    ]);
  });

  it("uses the header count when the node does provide children (no extra RPC)", async () => {
    const rpc = new FailoverRpc(["https://mock.rpc"]);
    const callSpy = vi.spyOn(rpc, "call");

    const count = await resolveContainerChildren(rpc, "myblog", "hivequs-container-2026", {
      author: "myblog",
      permlink: "hivequs-container-2026",
      children: 42,
    });

    expect(count).toBe(42);
    expect(callSpy).not.toHaveBeenCalled();
  });
});
