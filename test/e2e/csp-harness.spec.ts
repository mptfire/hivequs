import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

let server: Server;
let baseUrl = "";
let iifeBundle = "";

const MOCK_DISCUSSION = {
  "myblog/hq-posts-launch-test": {
    author: "myblog",
    permlink: "hq-posts-launch-test",
    parent_author: "myblog",
    parent_permlink: "hivequs-container-2026",
    body: "Anchor body that must never render as a comment.",
    created: "2026-12-09T10:00:00",
    depth: 0,
    children: 4,
    is_paidout: false,
    author_reputation: 70.1,
  },
  "alice/re-1": {
    author: "alice",
    permlink: "re-1",
    parent_author: "myblog",
    parent_permlink: "hq-posts-launch-test",
    body: 'Great post! <script>window.__xss=1</script> <img src=x onerror="window.__xss=2"> [bad](javascript:alert(1)) ![pic](https://tracker.invalid/p.png)',
    created: "2026-12-09T10:05:00",
    depth: 1,
    children: 1,
    author_reputation: 64.5,
    stats: { total_votes: 7 },
  },
  "bob/re-2": {
    author: "bob",
    permlink: "re-2",
    parent_author: "alice",
    parent_permlink: "re-1",
    body: "Agreed — **bold** and `inline code` work cleanly.",
    created: "2026-12-09T10:10:00",
    depth: 2,
    children: 0,
    author_reputation: 52.0,
    stats: { total_votes: 2 },
  },
  "lowrep/re-3": {
    author: "lowrep",
    permlink: "re-3",
    parent_author: "myblog",
    parent_permlink: "hq-posts-launch-test",
    body: "Hidden until expanded.",
    created: "2026-12-09T10:12:00",
    depth: 1,
    children: 0,
    author_reputation: 12.0,
    stats: { total_votes: 0 },
  },
  "spammer/re-4": {
    author: "spammer",
    permlink: "re-4",
    parent_author: "myblog",
    parent_permlink: "hq-posts-launch-test",
    body: "Observer-muted spam must be pruned.",
    created: "2026-12-09T10:15:00",
    depth: 1,
    children: 0,
    author_reputation: 30.0,
    stats: { gray: true, total_votes: 0 },
  },
};

function strictCspHeader(origin: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    `connect-src ${origin}`,
    "img-src 'self'",
    "frame-src 'none'",
    "base-uri 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types 'none'",
  ].join("; ");
}

function handleRequest(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url ?? "/";

  if (req.method === "POST" && url === "/rpc") {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      const parsed = JSON.parse(body) as { id?: number; method?: string };
      res.writeHead(200, { "content-type": "application/json" });
      if (parsed.method === "bridge.get_discussion") {
        res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id ?? 1, result: MOCK_DISCUSSION }));
        return;
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id ?? 1, result: null }));
    });
    return;
  }

  if (url === "/assets/hivequs.iife.js") {
    res.writeHead(200, {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(iifeBundle);
    return;
  }

  if (url === "/script-mode.html") {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": strictCspHeader(baseUrl),
      "referrer-policy": "no-referrer",
    });
    res.end(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Hivequs Strict CSP Test</title></head>
<body>
  <main>
    <h1>Article</h1>
    <script
      src="/assets/hivequs.iife.js"
      data-hivequs
      data-author="myblog"
      data-permlink="hq-posts-launch-test"
      data-rpc="${baseUrl}/rpc"
      data-avatars="initials"
      data-lazy="immediate"
    ></script>
  </main>
</body>
</html>`);
    return;
  }

  res.writeHead(404);
  res.end("Not found");
}

test.beforeAll(async () => {
  iifeBundle = readFileSync(resolve(process.cwd(), "dist/hivequs.iife.js"), "utf8");
  server = createServer(handleRequest);

  await new Promise<void>((resolveListen) => {
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${String(addr.port)}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolveClose) => {
    server.close(() => resolveClose());
  });
});

test("renders Hive thread under strict CSP + Trusted Types with zero violations and neutralizes XSS", async ({
  page,
}) => {
  const cspViolations: Array<{ directive: string; blockedURI: string; sample: string }> = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  await page.exposeFunction("__recordCspViolation", (v: { directive: string; blockedURI: string; sample: string }) => {
    cspViolations.push(v);
  });

  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const fn = (window as unknown as { __recordCspViolation?: (v: unknown) => void }).__recordCspViolation;
      fn?.({
        directive: event.violatedDirective,
        blockedURI: event.blockedURI,
        sample: event.sample,
      });
    });
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(`${baseUrl}/script-mode.html`, { waitUntil: "networkidle" });

  // Wait for Shadow DOM widget to render the 3 visible comments (spammer muted & pruned).
  const widget = page.locator("hive-qus");
  await expect(widget.locator(".hq-title")).toHaveText("3 Comments");

  // Anchor body and muted spammer must not appear.
  await expect(widget).not.toContainText("Anchor body that must never render");
  await expect(widget).not.toContainText("Observer-muted spam must be pruned");

  // Verify nested reply rendered cleanly.
  await expect(widget).toContainText("@alice");
  await expect(widget).toContainText("@bob");

  // External markdown image rendered as link chip, zero <img> tags inside shadow root.
  await expect(widget.locator("a.hq-img-link")).toHaveText("[Image: pic]");
  await expect(widget.locator("img")).toHaveCount(0);

  // Low-reputation comment starts collapsed and reveals on click.
  await expect(widget).toContainText("Comment from @lowrep collapsed");
  await expect(widget).not.toContainText("Hidden until expanded.");
  await widget.getByRole("button", { name: "Show" }).click();
  await expect(widget).toContainText("Hidden until expanded.");

  // Sort switch works cleanly without errors.
  await widget.locator("#hq-sort").selectOption("votes");
  await expect(widget.locator(".hq-list > .hq-comment").first()).toContainText("@alice");

  // Confirm XSS globals were never triggered.
  const xssFlag = await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss);
  expect(xssFlag).toBeUndefined();

  // Hard gate: zero CSP, Trusted Types, console, or page errors.
  expect(cspViolations).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
