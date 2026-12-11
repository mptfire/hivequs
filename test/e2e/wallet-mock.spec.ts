import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

let server: Server;
let baseUrl = "";
let iifeBundle = "";
let discussionMode: "loaded" | "uninitialized" = "loaded";

const VALID_HEX_SIG_130 = "a".repeat(130);

const LOADED_DISCUSSION = {
  "myblog/hq-posts-demo-12345678": {
    author: "myblog",
    permlink: "hq-posts-demo-12345678",
    parent_author: "myblog",
    parent_permlink: "hivequs-container-2026",
    community: "hive-123456",
    body: "",
    created: "2026-12-09T10:00:00",
    depth: 0,
    children: 1,
    author_reputation: 70,
  },
  "alice/re-1": {
    author: "alice",
    permlink: "re-1",
    parent_author: "myblog",
    parent_permlink: "hq-posts-demo-12345678",
    body: "Existing Hive comment",
    created: "2026-12-09T10:05:00",
    depth: 1,
    children: 0,
    author_reputation: 60,
    stats: { total_votes: 3 },
  },
};

function handleRequest(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url ?? "/";

  if (req.method === "POST" && url === "/rpc") {
    let body = "";
    req.on("data", (c: Buffer) => {
      body += c.toString("utf8");
    });
    req.on("end", () => {
      const parsed = JSON.parse(body) as { id?: number; method?: string };
      res.writeHead(200, { "content-type": "application/json" });
      if (parsed.method === "bridge.get_discussion") {
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id ?? 1,
            result: discussionMode === "loaded" ? LOADED_DISCUSSION : {},
          })
        );
        return;
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id ?? 1, result: null }));
    });
    return;
  }

  if (url === "/assets/hivequs.iife.js") {
    res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
    res.end(iifeBundle);
    return;
  }

  if (url === "/page.html") {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        `connect-src ${baseUrl}`,
        "img-src 'self'",
        "frame-src 'none'",
        "require-trusted-types-for 'script'",
        "trusted-types 'none'",
      ].join("; "),
    });
    res.end(`<!doctype html>
<html><head><meta charset="utf-8"><title>Demo Article</title></head>
<body>
  <script
    src="/assets/hivequs.iife.js"
    data-hivequs
    data-author="myblog"
    data-permlink="hq-posts-demo-12345678"
    data-container-permlink="hivequs-container-2026"
    data-community="hive-123456"
    data-rpc="${baseUrl}/rpc"
    data-avatars="initials"
    data-enable-votes="true"
    data-lazy="immediate"
  ></script>
</body></html>`);
    return;
  }

  res.writeHead(404);
  res.end("Not found");
}

test.beforeAll(async () => {
  iifeBundle = readFileSync(resolve(process.cwd(), "dist/hivequs.iife.js"), "utf8");
  server = createServer(handleRequest);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${String(addr.port)}`;
});

test.afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

test("Fire Hive Key Signer signs 130-char hex login, posts optimistic reply, and owner mutes spam", async ({
  page,
}) => {
  discussionMode = "loaded";

  await page.addInitScript((sig) => {
    const calls: Array<{ method: string; account: string; keyType: string; payload: unknown }> = [];
    (window as unknown as { __signerCalls: typeof calls }).__signerCalls = calls;

    (window as unknown as { fireHiveSigner: Record<string, unknown> }).fireHiveSigner = {
      async requestSignBuffer(account: string, message: string, keyType: string) {
        calls.push({ method: "requestSignBuffer", account, keyType, payload: message });
        return { success: true, result: sig };
      },
      async requestBroadcast(account: string, operations: unknown, keyType: string) {
        calls.push({ method: "requestBroadcast", account, keyType, payload: operations });
        return { success: true, result: { id: "tx-mock-001" } };
      },
    };
  }, VALID_HEX_SIG_130);

  await page.goto(`${baseUrl}/page.html`, { waitUntil: "networkidle" });
  const widget = page.locator("hive-qus");

  await expect(widget.locator(".hq-title")).toHaveText("1 Comment");

  // Sign in as site owner (@myblog) via Fire Hive Key Signer.
  await widget.getByRole("button", { name: "Sign in with Hive" }).click();
  await widget.locator(".hq-input").fill("myblog");
  await widget.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(widget.getByRole("button", { name: "Sign out (@myblog)" })).toBeVisible();

  // Post a top-level comment and verify optimistic insertion.
  await widget.locator(".hq-textarea").fill("Testing **Fire Hive Key Signer** reply!");
  await widget.getByRole("button", { name: "Post Comment" }).click();
  await expect(widget.locator(".hq-title")).toHaveText("2 Comments");
  await expect(widget).toContainText("Testing Fire Hive Key Signer reply!");

  // Owner mutes @alice's comment via Hivemind community mutePost.
  await widget.locator('[data-comment-key="alice/re-1"]').getByRole("button", { name: "Mute Comment" }).click();
  await expect(widget).not.toContainText("Existing Hive comment");

  // Inspect exact signed payloads and confirm strictly Posting authority.
  const calls = await page.evaluate(
    () => (window as unknown as { __signerCalls: Array<{ method: string; keyType: string; payload: unknown }> }).__signerCalls
  );

  expect(calls).toHaveLength(3);
  expect(calls[0]?.method).toBe("requestSignBuffer");
  expect(calls[0]?.keyType).toBe("Posting");

  expect(calls[1]?.method).toBe("requestBroadcast");
  expect(calls[1]?.keyType).toBe("Posting");
  expect((calls[1]?.payload as Array<[string, unknown]>)[0]?.[0]).toBe("comment");

  const muteOp = (calls[2]?.payload as Array<[string, { id: string; json: string; required_auths: unknown[] }]>)[0];
  expect(muteOp?.[0]).toBe("custom_json");
  expect(muteOp?.[1].id).toBe("community");
  expect(muteOp?.[1].required_auths).toEqual([]);
  expect((JSON.parse(muteOp?.[1].json ?? "[]") as unknown[])[0]).toBe("mutePost");
});

test("Mode B uninitialized thread shows Initialize Thread strictly to owner", async ({ page }) => {
  discussionMode = "uninitialized";

  await page.addInitScript((sig) => {
    const opsLog: unknown[] = [];
    (window as unknown as { __initOps: unknown[] }).__initOps = opsLog;
    (window as unknown as { fireHiveSigner: Record<string, unknown> }).fireHiveSigner = {
      async requestSignBuffer() {
        return { success: true, result: sig };
      },
      async requestBroadcast(_account: string, operations: unknown) {
        opsLog.push(operations);
        return { success: true, result: { id: "tx-init-001" } };
      },
    };
  }, VALID_HEX_SIG_130);

  await page.goto(`${baseUrl}/page.html`, { waitUntil: "networkidle" });
  const widget = page.locator("hive-qus");

  // Visitor sees uninitialized message without Initialize Thread button.
  await expect(widget).toContainText("Comments are not initialized on Hive");
  await expect(widget.getByRole("button", { name: "Initialize Thread" })).toHaveCount(0);

  // Sign in as @myblog -> Initialize Thread appears and broadcasts comment + 0.000 HBD comment_options.
  await widget.getByRole("button", { name: "Sign in with Hive" }).click();
  await widget.locator(".hq-input").fill("myblog");
  await widget.getByRole("button", { name: "Sign In", exact: true }).click();
  await widget.getByRole("button", { name: "Initialize Thread" }).click();

  await expect(widget).toContainText("No comments yet.");
  const initOps = await page.evaluate(() => (window as unknown as { __initOps: Array<Array<[string, Record<string, unknown>]>> }).__initOps);
  expect(initOps[0]?.[0]?.[0]).toBe("comment");
  expect(initOps[0]?.[1]?.[0]).toBe("comment_options");
  expect(initOps[0]?.[1]?.[1]?.max_accepted_payout).toBe("0.000 HBD");
});
