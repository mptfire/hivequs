import { describe, expect, it, vi } from "vitest";
import {
  HIVEMIND_REPLY_CAP_WARNING,
  HiveRpcClient,
  HiveRpcError,
  RPC_STORAGE_KEY,
} from "../../src/rpc/client";
import type { HiveBridgePost } from "../../src/shared/types";

function createMemoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makePost(author: string, permlink: string): HiveBridgePost {
  return {
    author,
    permlink,
    parent_author: "",
    parent_permlink: "hivequs",
    body: "hello",
    created: "2026-12-09T12:00:00",
    depth: 0,
    children: 0,
  };
}

describe("HiveRpcClient", () => {
  it("fails over across HTTP 5xx and JSON-RPC server errors, caching the healthy endpoint", async () => {
    const storage = createMemoryStorage();
    const calledUrls: string[] = [];

    const fetchFn: typeof fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calledUrls.push(url);

      if (url === "https://node1.test") {
        return jsonResponse({ error: "bad gateway" }, 502);
      }
      if (url === "https://node2.test") {
        return jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32603, message: "Internal error" },
        });
      }
      return jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          "myblog/hq-test-12345678": makePost("myblog", "hq-test-12345678"),
        },
      });
    });

    const client = new HiveRpcClient({
      endpoints: ["https://node1.test", "https://node2.test", "https://node3.test"],
      storage,
      fetchFn,
    });

    const res = await client.getDiscussion("@MyBlog", "hq-test-12345678");
    expect(res.status).toBe("ok");
    expect(res.endpoint).toBe("https://node3.test");
    expect(calledUrls).toEqual(["https://node1.test", "https://node2.test", "https://node3.test"]);
    expect(storage.getItem(RPC_STORAGE_KEY)).toBe("https://node3.test");

    // Subsequent call must start directly with cached healthy node3.
    calledUrls.length = 0;
    await client.getDiscussion("myblog", "hq-test-12345678");
    expect(calledUrls).toEqual(["https://node3.test"]);
  });

  it("ignores cached endpoints that are no longer in the configured list", () => {
    const storage = createMemoryStorage();
    storage.setItem(RPC_STORAGE_KEY, "https://stale.test");

    const client = new HiveRpcClient({
      endpoints: ["https://a.test", "https://b.test"],
      storage,
    });

    expect(client.getOrderedEndpoints()).toEqual(["https://a.test", "https://b.test"]);
  });

  it("aborts slow endpoints via timeout and fails over to the next node", async () => {
    const storage = createMemoryStorage();
    const fetchFn: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://slow.test") {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          "myblog/hq-fast-11111111": makePost("myblog", "hq-fast-11111111"),
        },
      });
    });

    const client = new HiveRpcClient({
      endpoints: ["https://slow.test", "https://fast.test"],
      timeoutMs: 25,
      storage,
      fetchFn,
    });

    const res = await client.getDiscussion("myblog", "hq-fast-11111111");
    expect(res.status).toBe("ok");
    expect(res.endpoint).toBe("https://fast.test");
  });

  it("treats empty maps and -32602 post-not-found responses as uninitialized without failing over", async () => {
    const storage = createMemoryStorage();
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32602, message: "Invalid parameters: post does not exist" },
      })
    );

    const client = new HiveRpcClient({
      endpoints: ["https://node1.test", "https://node2.test"],
      storage,
      fetchFn,
    });

    const res = await client.getDiscussion("myblog", "hq-missing-00000000");
    expect(res.status).toBe("uninitialized");
    expect(res.posts).toEqual({});
    expect(res.endpoint).toBe("https://node1.test");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("flags approachingReplyCap when reply count hits Hivemind warning threshold", async () => {
    const posts: Record<string, HiveBridgePost> = {
      "myblog/anchor": makePost("myblog", "anchor"),
    };
    for (let i = 0; i < HIVEMIND_REPLY_CAP_WARNING; i++) {
      const perm = `reply-${String(i)}`;
      posts[`user/${perm}`] = makePost("user", perm);
    }

    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({ jsonrpc: "2.0", id: 1, result: posts })
    );

    const client = new HiveRpcClient({
      endpoints: ["https://node1.test"],
      storage: null,
      fetchFn,
    });

    const res = await client.getDiscussion("myblog", "anchor");
    expect(res.status).toBe("ok");
    expect(res.approachingReplyCap).toBe(true);
  });

  it("throws HiveRpcError when all endpoints fail and clears stale cache", async () => {
    const storage = createMemoryStorage();
    storage.setItem(RPC_STORAGE_KEY, "https://node1.test");

    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(new Error("network down"));

    const client = new HiveRpcClient({
      endpoints: ["https://node1.test", "https://node2.test"],
      storage,
      fetchFn,
    });

    await expect(client.getDiscussion("myblog", "post-1")).rejects.toBeInstanceOf(HiveRpcError);
    expect(storage.getItem(RPC_STORAGE_KEY)).toBeNull();
  });

  it("fetches post headers and returns null when missing", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          result: { author: "myblog", permlink: "p1", children: 12 },
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          jsonrpc: "2.0",
          id: 2,
          error: { code: -32602, message: "Post does not exist" },
        })
      );

    const client = new HiveRpcClient({
      endpoints: ["https://node1.test"],
      storage: null,
      fetchFn,
    });

    const found = await client.getPostHeader("myblog", "p1");
    expect(found.header?.children).toBe(12);

    const missing = await client.getPostHeader("myblog", "missing");
    expect(missing.header).toBeNull();
  });
});
