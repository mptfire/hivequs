#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import createBeekeeper from "@hiveio/beekeeper";
import { createHiveChain, type IHiveChainInterface } from "@hiveio/wax";
import BeekeeperProvider from "@hiveio/wax-signers-beekeeper";
import { canonicalizeUrl, deriveArticlePermlink } from "../src/shared/canonical.js";
import { escapeMarkdownLinkLabel, escapeMarkdownUrl } from "../src/shared/markdownEscape.js";

const EXIT_OK = 0;
const EXIT_ERROR = 1;
const EXIT_AUTH_VIOLATION = 2;
const EXIT_LOW_RC = 3;

const DEFAULT_RPCS = [
  "https://api.hive.blog",
  "https://api.deathwing.me",
  "https://techcoderx.com",
];

interface SourceEntry {
  url: string;
  title: string;
}

interface AnchorPlanItem {
  url: string;
  canonicalUrl: string;
  title: string;
  permlink: string;
}

interface RpcResponse<T> {
  result?: T;
  error?: { code: number; message: string };
}

interface PostHeaderResult {
  author?: string;
  permlink?: string;
  children?: number;
}

interface AccountAuthority {
  key_auths: Array<[string, number]>;
}

interface FindAccountsResult {
  accounts: Array<{
    name: string;
    owner: AccountAuthority;
    active: AccountAuthority;
    posting: AccountAuthority;
  }>;
}

interface FindRcAccountsResult {
  rc_accounts: Array<{
    account: string;
    rc_manabar: { current_mana: string | number; last_update_time: number };
    max_rc: string | number;
  }>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Deterministic client/not-found answers from a HEALTHY node (-32602/-32600,
 * "does not exist", "not found"): failover is pointless, so these propagate
 * immediately. Transient server errors (e.g. -32603) still fail over.
 */
function isDeterministicRpcError(err: { code: number; message: string }): boolean {
  if (err.code === -32602 || err.code === -32600) return true;
  const msg = err.message.toLowerCase();
  return msg.includes("does not exist") || msg.includes("not found");
}

/**
 * A deterministic JSON-RPC 2.0 application error received from a healthy node.
 * The caller inspects the message to classify not-found responses.
 */
class RpcApplicationError extends Error {}

/**
 * Minimal JSON-RPC 2.0 helper with multi-node failover for Hivemind bridge & RC reads.
 */
export class FailoverRpc {
  private readonly nodes: string[];
  private activeIndex = 0;

  constructor(nodes: string[]) {
    this.nodes = nodes.length > 0 ? nodes : DEFAULT_RPCS;
  }

  get currentEndpoint(): string {
    return this.nodes[this.activeIndex] ?? DEFAULT_RPCS[0]!;
  }

  async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    let lastError: unknown;

    for (let attempt = 0; attempt < this.nodes.length; attempt++) {
      const idx = (this.activeIndex + attempt) % this.nodes.length;
      const endpoint = this.nodes[idx]!;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);

      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          signal: controller.signal,
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status} from ${endpoint}`);
        }

        const payload = (await res.json()) as RpcResponse<T>;
        if (payload.error) {
          const detail = `RPC ${method} error ${payload.error.code}: ${payload.error.message}`;
          if (isDeterministicRpcError(payload.error)) {
            // Healthy node gave a deterministic answer: propagate now, no failover.
            throw new RpcApplicationError(detail);
          }
          // Transient server error (e.g. -32603): try the next node.
          throw new Error(detail);
        }

        this.activeIndex = idx;
        return payload.result as T;
      } catch (err) {
        if (err instanceof RpcApplicationError) {
          throw err;
        }
        lastError = err;
      } finally {
        clearTimeout(timer);
      }
    }

    throw new Error(`All Hive RPC nodes failed for ${method}: ${String(lastError)}`);
  }
}

/**
 * Fetches post header via bridge.get_post_header. Returns null if post does not exist.
 */
async function getPostHeader(
  rpc: FailoverRpc,
  author: string,
  permlink: string
): Promise<PostHeaderResult | null> {
  try {
    const result = await rpc.call<PostHeaderResult | null>("bridge.get_post_header", {
      author,
      permlink,
    });
    if (!result || !result.permlink) return null;
    return result;
  } catch (err) {
    const msg = String(err);
    // Hivemind returns -32602 / "Post does not exist" for missing permlinks.
    if (msg.includes("does not exist") || msg.includes("-32602") || msg.includes("not found")) {
      return null;
    }
    throw err;
  }
}

/**
 * Hard security guardrail: verifies WIF derives strictly to a Posting authority key
 * and is NOT reused as an Active or Owner key.
 */
export async function assertPostingKeyOnly(
  chain: IHiveChainInterface,
  rpc: FailoverRpc,
  author: string,
  wif: string
): Promise<string> {
  const derivedPubKey = chain.calculatePublicKey(wif);
  const res = await rpc.call<FindAccountsResult>("database_api.find_accounts", {
    accounts: [author],
  });
  const account = res.accounts[0];
  if (!account) {
    throw new Error(`Hive account "@${author}" was not found on chain.`);
  }

  const hasKey = (auth: AccountAuthority): boolean =>
    auth.key_auths.some(([pub]) => pub === derivedPubKey);

  if (hasKey(account.owner) || hasKey(account.active)) {
    console.error(
      `SECURITY ABORT: Key supplied in HIVEQUS_POSTING_KEY matches Active or Owner authority for @${author}.`
    );
    process.exit(EXIT_AUTH_VIOLATION);
  }

  if (!hasKey(account.posting)) {
    console.error(
      `SECURITY ABORT: Derived public key ${derivedPubKey} is not authorized as a Posting key for @${author}.`
    );
    process.exit(EXIT_AUTH_VIOLATION);
  }

  return derivedPubKey;
}

/**
 * Verifies account Resource Credits meet minimum percentage threshold before broadcasting.
 */
async function checkResourceCredits(
  rpc: FailoverRpc,
  author: string,
  minRcPercent: number
): Promise<void> {
  const res = await rpc.call<FindRcAccountsResult>("rc_api.find_rc_accounts", {
    accounts: [author],
  });
  const rc = res.rc_accounts[0];
  if (!rc) {
    throw new Error(`Could not fetch RC state for @${author}`);
  }

  const maxRc = BigInt(rc.max_rc);
  const currentMana = BigInt(rc.rc_manabar.current_mana);
  if (maxRc <= 0n) {
    console.error(`RC ABORT: @${author} has 0 max RC.`);
    process.exit(EXIT_LOW_RC);
  }

  // Hive regenerates RC mana linearly to 100% over 432,000 seconds (5 days).
  // Idle accounts after prior usage must not falsely fail the pre-flight.
  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const lastUpdate = BigInt(rc.rc_manabar.last_update_time);
  const elapsed = nowSec > lastUpdate ? nowSec - lastUpdate : 0n;
  const regenerated = currentMana + (maxRc * elapsed) / 432_000n;
  const effectiveMana = regenerated > maxRc ? maxRc : regenerated;

  const percent = Number((effectiveMana * 10_000n) / maxRc) / 100;
  const lastUpdateIso = new Date(Number(lastUpdate * 1000n)).toISOString();
  console.log(
    `RC pre-flight for @${author}: ${percent.toFixed(2)}% available (mana regenerated since ${lastUpdateIso}).`
  );

  if (percent < minRcPercent) {
    console.error(
      `RC ABORT: Available RC (${percent.toFixed(2)}%) is below --min-rc-percent (${minRcPercent}%).`
    );
    process.exit(EXIT_LOW_RC);
  }
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function deriveTitleFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname.replace(/\/+$/, "");
    const leaf = pathname.split("/").pop() ?? "Discussion";
    return leaf.replace(/[-_]+/g, " ").trim() || "Discussion";
  } catch {
    return "Discussion";
  }
}

export async function loadSourceEntries(source: string): Promise<SourceEntry[]> {
  let raw: string;
  if (source.startsWith("https://") || source.startsWith("http://")) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    let res: Response;
    try {
      res = await fetch(source, { signal: controller.signal, referrerPolicy: "no-referrer" });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new Error(`Failed to fetch source ${source}: HTTP ${res.status}`);
    raw = await res.text();
  } else {
    raw = await readFile(source, "utf8");
  }

  const trimmed = raw.trim();

  // 1. JSON array (["https://..."] or [{ url, title }])
  if (trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed) as Array<string | { url?: string; title?: string }>;
    const entries: SourceEntry[] = [];
    for (const item of parsed) {
      if (typeof item === "string") {
        entries.push({ url: item, title: deriveTitleFromUrl(item) });
      } else if (item.url) {
        entries.push({ url: item.url, title: item.title?.trim() || deriveTitleFromUrl(item.url) });
      }
    }
    return entries;
  }

  // 2. RSS <item>
  if (trimmed.includes("<item>") || trimmed.includes("<item ")) {
    const entries: SourceEntry[] = [];
    const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    for (const m of trimmed.matchAll(itemRe)) {
      const block = m[1] ?? "";
      const linkMatch = /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block);
      const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block);
      const url = linkMatch ? decodeXmlEntities(linkMatch[1] ?? "") : "";
      if (url) {
        entries.push({
          url,
          title: titleMatch ? decodeXmlEntities(titleMatch[1] ?? "") : deriveTitleFromUrl(url),
        });
      }
    }
    return entries;
  }

  // 3. Atom <entry>
  if (trimmed.includes("<entry>") || trimmed.includes("<entry ")) {
    const entries: SourceEntry[] = [];
    const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
    for (const m of trimmed.matchAll(entryRe)) {
      const block = m[1] ?? "";
      const hrefMatch = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i.exec(block);
      const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block);
      const url = hrefMatch ? decodeXmlEntities(hrefMatch[1] ?? "") : "";
      if (url) {
        entries.push({
          url,
          title: titleMatch ? decodeXmlEntities(titleMatch[1] ?? "") : deriveTitleFromUrl(url),
        });
      }
    }
    return entries;
  }

  // 4. XML Sitemap <url><loc>
  const entries: SourceEntry[] = [];
  const locRe = /<loc\b[^>]*>([\s\S]*?)<\/loc>/gi;
  for (const m of trimmed.matchAll(locRe)) {
    const url = decodeXmlEntities(m[1] ?? "");
    if (url) {
      entries.push({ url, title: deriveTitleFromUrl(url) });
    }
  }
  return entries;
}

async function mapConcurrent<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function run(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]!);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => run());
  await Promise.all(workers);
  return results;
}

interface SignerSession {
  chain: IHiveChainInterface;
  broadcastCommentWithOptions: (args: {
    parentAuthor: string;
    parentPermlink: string;
    author: string;
    permlink: string;
    title: string;
    body: string;
    jsonMetadata: Record<string, unknown>;
    allowPayout: boolean;
  }) => Promise<string>;
  close: () => Promise<void>;
}

async function createSignerSession(
  rpc: FailoverRpc,
  author: string,
  wif: string
): Promise<SignerSession> {
  const chain = await createHiveChain({
    apiEndpoint: rpc.currentEndpoint,
    apiTimeout: 10_000,
  });

  const publicKey = await assertPostingKeyOnly(chain, rpc, author, wif);

  const beekeeper = await createBeekeeper({ inMemory: true });
  const salt = randomBytes(16).toString("hex");
  const session = beekeeper.createSession(salt);
  const { wallet } = await session.createWallet("hivequs-ephemeral", randomBytes(24).toString("hex"), true);
  await wallet.importKey(wif);

  const provider = BeekeeperProvider.for(chain, wallet, publicKey);

  return {
    chain,
    async broadcastCommentWithOptions(args) {
      const tx = await chain.createTransaction();
      tx.pushOperation({
        comment_operation: {
          parent_author: args.parentAuthor,
          parent_permlink: args.parentPermlink,
          author: args.author,
          permlink: args.permlink,
          title: args.title,
          body: args.body,
          json_metadata: JSON.stringify(args.jsonMetadata),
        },
      });

      if (!args.allowPayout) {
        tx.pushOperation({
          comment_options_operation: {
            author: args.author,
            permlink: args.permlink,
            max_accepted_payout: chain.hbdSatoshis(0),
            percent_hbd: 10000,
            allow_votes: true,
            allow_curation_rewards: true,
            extensions: [],
          },
        });
      }

      await provider.signTransaction(tx);
      await chain.broadcast(tx);
      return tx.id;
    },
    async close() {
      wallet.close();
      session.close();
      await beekeeper.delete();
    },
  };
}

/**
 * Resolves the container's real reply count. Real hivemind nodes omit
 * `children` on bridge.get_post_header (verified on api.hive.blog,
 * api.deathwing.me, techcoderx.com), which silently pinned the capacity check
 * to 0 and prevented --auto-rotate from ever triggering. Falls back to the
 * positional condenser_api.get_content call, which always carries `children`.
 */
export async function resolveContainerChildren(
  rpc: FailoverRpc,
  author: string,
  containerPermlink: string,
  header: PostHeaderResult
): Promise<number> {
  if (typeof header.children === "number") return header.children;
  const content = await rpc.call<{ children?: number } | null>("condenser_api.get_content", [
    author,
    containerPermlink,
  ] as unknown as Record<string, unknown>);
  return content?.children ?? 0;
}

export function nextContainerShard(permlink: string): string {
  const match = /^(hivequs-container-\d{4})(?:-(\d+))?$/.exec(permlink);
  if (!match) return `${permlink}-2`;
  const base = match[1]!;
  const seq = match[2] ? Number.parseInt(match[2], 10) + 1 : 2;
  return `${base}-${seq}`;
}

async function createContainerPost(
  signer: SignerSession,
  opts: {
    author: string;
    site: string;
    community: string;
    permlink: string;
    shard: string;
    allowPayout: boolean;
  }
): Promise<string> {
  const parentPermlink = opts.community || "hivequs";
  const tags = opts.community ? [opts.community, "hivequs", "comments"] : ["hivequs", "comments"];

  return signer.broadcastCommentWithOptions({
    parentAuthor: "",
    parentPermlink,
    author: opts.author,
    permlink: opts.permlink,
    title: `Hivequs Comment Container — ${new URL(opts.site).hostname} (${opts.shard})`,
    body: [
      `Automated Hivequs comment anchor container for **${opts.site}**.`,
      "",
      "Each level-1 reply beneath this post anchors a dedicated comment thread for one canonical page URL.",
    ].join("\n"),
    jsonMetadata: {
      app: "hivequs/1.0",
      format: "markdown",
      tags,
      hivequs: {
        schema: 1,
        type: "container",
        site: opts.site,
        shard: opts.shard,
      },
    },
    allowPayout: opts.allowPayout,
  });
}

function printUsage(): void {
  console.log(`
hivequs-sync — Hivequs Container & Anchor Sync CLI

Environment:
  HIVEQUS_POSTING_KEY   Hive Posting WIF (Active/Owner keys are rejected with exit code 2)

Commands:
  hivequs-sync init-container --author <acct> --site <https://...> [--community hive-xxxxxx] [--shard 2026] [--dry-run]
  hivequs-sync sync --author <acct> --container <permlink> --source <sitemap.xml|rss.xml|urls.json>
                    [--site <https://...>] [--community hive-xxxxxx] [--rpc <csv>]
                    [--delay-ms 3500] [--min-rc-percent 10] [--max-anchors 500]
                    [--auto-rotate] [--allow-payout] [--dry-run]
`);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      author: { type: "string" },
      site: { type: "string" },
      community: { type: "string", default: "" },
      shard: { type: "string", default: String(new Date().getUTCFullYear()) },
      container: { type: "string" },
      source: { type: "string" },
      rpc: { type: "string", default: DEFAULT_RPCS.join(",") },
      "delay-ms": { type: "string", default: "3500" },
      "min-rc-percent": { type: "string", default: "10" },
      "max-anchors": { type: "string", default: "500" },
      "allow-payout": { type: "boolean", default: false },
      "auto-rotate": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  const command = positionals[0];
  if (values.help || !command) {
    printUsage();
    process.exit(EXIT_OK);
  }

  const author = values.author?.trim().replace(/^@/, "").toLowerCase();
  if (!author) {
    console.error("Missing required flag: --author");
    process.exit(EXIT_ERROR);
  }

  const rpcNodes = values.rpc.split(",").map((s) => s.trim()).filter(Boolean);
  const rpc = new FailoverRpc(rpcNodes);
  const dryRun = values["dry-run"];
  const allowPayout = values["allow-payout"];
  const minRcPercent = Number.parseFloat(values["min-rc-percent"]);

  // Command 1: init-container
  if (command === "init-container") {
    if (!values.site) {
      console.error("init-container requires --site <https://example.com>");
      process.exit(EXIT_ERROR);
    }

    const site = canonicalizeUrl(values.site);
    const shard = values.shard;
    const permlink = `hivequs-container-${shard}`;

    const existing = await getPostHeader(rpc, author, permlink);
    if (existing) {
      console.log(`Container @${author}/${permlink} already exists (children: ${existing.children ?? 0}).`);
      process.exit(EXIT_OK);
    }

    if (dryRun) {
      console.log(`[DRY RUN] Would create container @${author}/${permlink} for ${site}.`);
      process.exit(EXIT_OK);
    }

    const wif = process.env.HIVEQUS_POSTING_KEY?.trim();
    if (!wif) {
      console.error("Missing HIVEQUS_POSTING_KEY environment variable.");
      process.exit(EXIT_ERROR);
    }

    await checkResourceCredits(rpc, author, minRcPercent);
    const signer = await createSignerSession(rpc, author, wif);
    try {
      const txId = await createContainerPost(signer, {
        author,
        site,
        community: values.community,
        permlink,
        shard,
        allowPayout,
      });
      console.log(`Created container @${author}/${permlink} (tx: ${txId})`);
    } finally {
      await signer.close();
    }
    process.exit(EXIT_OK);
  }

  // Command 2: sync
  if (command === "sync") {
    let containerPermlink = values.container?.trim();
    const source = values.source?.trim();
    if (!containerPermlink || !source) {
      console.error("sync requires --container <permlink> and --source <sitemap|rss|json>");
      process.exit(EXIT_ERROR);
    }

    const delayMs = Math.max(3_500, Number.parseInt(values["delay-ms"], 10));
    const maxAnchors = Number.parseInt(values["max-anchors"], 10);

    // 1. Parse and deduplicate source URLs
    const rawEntries = await loadSourceEntries(source);
    const seen = new Map<string, AnchorPlanItem>();

    for (const entry of rawEntries) {
      const { canonicalUrl, permlink } = await deriveArticlePermlink(entry.url);
      if (!seen.has(permlink)) {
        seen.set(permlink, {
          url: entry.url,
          canonicalUrl,
          title: entry.title,
          permlink,
        });
      }
    }

    const planned = Array.from(seen.values());
    console.log(`Parsed ${planned.length} unique canonical URLs from ${source}.`);

    // 2. Verify active container exists and check capacity
    const containerHeader = await getPostHeader(rpc, author, containerPermlink);
    if (!containerHeader) {
      console.error(
        `Container @${author}/${containerPermlink} does not exist. Run "hivequs-sync init-container" first.`
      );
      process.exit(EXIT_ERROR);
    }

    let containerChildren = await resolveContainerChildren(
      rpc,
      author,
      containerPermlink,
      containerHeader
    );
    console.log(`Active container @${author}/${containerPermlink} has ${containerChildren} replies.`);

    // 3. Diff against Hive chain
    const checks = await mapConcurrent(planned, 8, async (item) => {
      const header = await getPostHeader(rpc, author, item.permlink);
      return { item, exists: header !== null };
    });

    const missing = checks.filter((c) => !c.exists).map((c) => c.item);
    console.log(
      `Chain diff complete: ${planned.length - missing.length} existing, ${missing.length} missing.`
    );

    if (missing.length === 0) {
      console.log("All URLs are already anchored. Nothing to broadcast.");
      process.exit(EXIT_OK);
    }

    if (containerChildren + missing.length > maxAnchors) {
      if (values["auto-rotate"]) {
        const nextPerm = nextContainerShard(containerPermlink);
        console.log(
          `Container capacity (${maxAnchors}) would be exceeded; rotating to @${author}/${nextPerm}.`
        );
        containerPermlink = nextPerm;
      } else {
        console.warn(
          `WARNING: Container @${author}/${containerPermlink} will reach ${containerChildren + missing.length} replies (limit: ${maxAnchors}). Pass --auto-rotate or provision a new shard soon.`
        );
      }
    }

    if (dryRun) {
      console.log(`\n[DRY RUN] Would publish ${missing.length} anchor(s) under @${author}/${containerPermlink}:`);
      for (const item of missing) {
        console.log(`  + ${item.permlink}  <-  ${item.canonicalUrl}`);
      }
      process.exit(EXIT_OK);
    }

    const wif = process.env.HIVEQUS_POSTING_KEY?.trim();
    if (!wif) {
      console.error("Missing HIVEQUS_POSTING_KEY environment variable.");
      process.exit(EXIT_ERROR);
    }

    await checkResourceCredits(rpc, author, minRcPercent);
    const signer = await createSignerSession(rpc, author, wif);

    try {
      // Create rotated container if --auto-rotate selected a new shard that does not exist yet
      if (values["auto-rotate"] && !(await getPostHeader(rpc, author, containerPermlink))) {
        const site = values.site
          ? canonicalizeUrl(values.site)
          : new URL(missing[0]!.canonicalUrl).origin;
        const shard = containerPermlink.replace(/^hivequs-container-/, "");
        const txId = await createContainerPost(signer, {
          author,
          site,
          community: values.community,
          permlink: containerPermlink,
          shard,
          allowPayout,
        });
        console.log(`Auto-rotated new container @${author}/${containerPermlink} (tx: ${txId})`);
        containerChildren = 0;
        await sleep(delayMs);
      }

      for (let idx = 0; idx < missing.length; idx++) {
        const item = missing[idx]!;
        // Feed titles are external input (sitemap/RSS/JSON). Escape before
        // embedding into the published anchor body; keep the raw clamped
        // title in json_metadata (JSON-encoded there, no markdown context).
        const metadataTitle = item.title.trim().slice(0, 200) || item.canonicalUrl;
        const txId = await signer.broadcastCommentWithOptions({
          parentAuthor: author,
          parentPermlink: containerPermlink,
          author,
          permlink: item.permlink,
          title: "",
          body: [
            `Discussion thread for **[${escapeMarkdownLinkLabel(item.title || item.canonicalUrl)}](${escapeMarkdownUrl(item.canonicalUrl)})**`,
            "",
            `Anchored by Hivequs · Canonical URL: \`${item.canonicalUrl}\``,
          ].join("\n"),
          jsonMetadata: {
            app: "hivequs/1.0",
            format: "markdown",
            tags: ["hivequs"],
            canonical_url: item.canonicalUrl,
            hivequs: {
              schema: 1,
              type: "anchor",
              url: item.canonicalUrl,
              title: metadataTitle,
            },
          },
          allowPayout,
        });

        containerChildren++;
        console.log(
          `[${idx + 1}/${missing.length}] Anchored @${author}/${item.permlink} (tx: ${txId})`
        );

        if (idx < missing.length - 1) {
          await sleep(delayMs);
        }
      }
    } finally {
      await signer.close();
    }

    process.exit(EXIT_OK);
  }

  console.error(`Unknown command: ${command}`);
  printUsage();
  process.exit(EXIT_ERROR);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error("hivequs-sync failed:", err);
    process.exit(EXIT_ERROR);
  });
}
