import { HiveRpcClient } from "./rpc/client";
import { deriveArticlePermlink } from "./shared/canonical";

const MAX_CONCURRENCY = 6;

export interface HydrateCountsOptions {
  author?: string;
  rpc?: readonly string[];
  permlinkPrefix?: string;
}

/**
 * Populates `[data-hivequs-count]` elements with comment counts from `bridge.get_post_header`.
 * Example:
 *   <span data-hivequs-count data-author="myblog" data-url="https://example.com/posts/a">0</span>
 */
export async function hydrateCommentCounts(
  doc: Document = document,
  defaults: HydrateCountsOptions = {}
): Promise<void> {
  const nodes = Array.from(doc.querySelectorAll<HTMLElement>("[data-hivequs-count]"));
  if (nodes.length === 0) return;

  // Fall back to <meta name="hivequs:rpc|author|permlink-prefix"> so strict-CSP
  // sites with custom RPC endpoints never hit the default public nodes here.
  const readMeta = (name: string): string | undefined => {
    const el = doc.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
    const content = el?.content.trim();
    return content ? content : undefined;
  };
  const metaRpc = readMeta("hivequs:rpc");
  const endpoints = defaults.rpc ?? (metaRpc ? metaRpc.split(",").map((s) => s.trim()).filter(Boolean) : undefined);
  const client = new HiveRpcClient(endpoints ? { endpoints } : undefined);
  const fallbackAuthor = (defaults.author ?? readMeta("hivequs:author") ?? "").trim().replace(/^@/, "").toLowerCase();
  const prefix = defaults.permlinkPrefix ?? readMeta("hivequs:permlink-prefix") ?? "hq";
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < nodes.length) {
      const el = nodes[cursor++];
      if (!el) continue;

      const author = (el.dataset.author ?? fallbackAuthor).trim().replace(/^@/, "").toLowerCase();
      if (!author) continue;

      try {
        let permlink = (el.dataset.permlink ?? "").trim().toLowerCase();
        if (!permlink) {
          const url = el.dataset.url ?? el.closest("a")?.href;
          if (!url) continue;
          const derived = await deriveArticlePermlink(url, prefix);
          permlink = derived.permlink;
        }

        const { header } = await client.getPostHeader(author, permlink);
        let count = header?.children;
        if (header && count === undefined) {
          // Real hivemind nodes omit `children` on bridge.get_post_header
          // (verified on api.hive.blog, api.deathwing.me, techcoderx.com).
          // Fall back to condenser_api.get_content, which always carries it.
          // condenser_api is positional by spec — array params (matching
          // cli/hivequs-sync.ts), not an object, so no node's named-parameter
          // coercion is relied upon.
          const { result } = await client.call<{ children?: number } | null>(
            "condenser_api.get_content",
            [author, permlink] as unknown as Record<string, unknown>
          );
          count = result?.children;
        }
        const n = count ?? 0;
        const singular = el.dataset.labelSingular ?? "comment";
        const plural = el.dataset.labelPlural ?? "comments";
        const rawOnly = el.dataset.countOnly === "true";

        el.textContent = rawOnly
          ? String(n)
          : `${String(n)} ${n === 1 ? singular : plural}`;
      } catch {
        // Leave fallback text untouched if a badge fails to load.
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(MAX_CONCURRENCY, nodes.length) }, () => worker())
  );
}
