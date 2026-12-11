import type {
  AnchorMetadata,
  CommentNode,
  CommentTreeResult,
  CommentVisibility,
  HiveBridgePost,
  SortOrder,
} from "../shared/types";

export interface BuildTreeOptions {
  anchorAuthor: string;
  anchorPermlink: string;
  /** Collapse visible comments whose author reputation is strictly below this threshold. Default: 25. */
  minRep?: number;
  /** Top-level sort order. Default: "oldest". */
  sort?: SortOrder;
  /** Also apply `sort` to nested replies (false keeps nested threads chronological). Default: false. */
  sortReplies?: boolean;
  /** Maximum visual indentation depth before clamping. Default: 6. */
  maxVisualDepth?: number;
}

const DEFAULT_MIN_REP = 25;
const DEFAULT_MAX_VISUAL_DEPTH = 6;
const DELETED_BODIES = new Set(["", "deleted", "[deleted]"]);

function canonicalKey(author: string, permlink: string): string {
  return `${author.trim().toLowerCase()}/${permlink.trim().toLowerCase()}`;
}

/**
 * Parses Hive UTC timestamps (which omit the trailing "Z") into epoch milliseconds.
 */
export function parseHiveTimestamp(isoUtc: string | undefined): number {
  if (!isoUtc) return 0;
  const normalized = isoUtc.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(isoUtc) ? isoUtc : `${isoUtc}Z`;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Normalizes Hive reputation into Hivemind's human-readable scale (default ~25).
 * Hivemind returns floats like `68.42`, whereas legacy condenser endpoints return raw log10 integers.
 */
export function normalizeReputation(raw: number | string | null | undefined): number {
  if (raw === undefined || raw === null || raw === "") return 25;
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return 25;

  // Already in Hivemind human-readable range (typically -50 to ~100).
  if (Math.abs(num) <= 1_000) {
    return Math.round(num * 100) / 100;
  }

  // Fallback for legacy raw reputation integers (e.g. 12345678901234).
  const isNegative = num < 0;
  const absVal = Math.abs(num);
  let score = Math.max(Math.log10(absVal) - 9, 0);
  if (isNegative) score = -score;
  score = score * 9 + 25;
  return Math.round(score * 100) / 100;
}

function computeNetRshares(post: HiveBridgePost): number {
  if (post.net_rshares !== undefined) {
    const parsed = Number(post.net_rshares);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (post.active_votes && post.active_votes.length > 0) {
    let sum = 0;
    for (const vote of post.active_votes) {
      const r = Number(vote.rshares ?? 0);
      if (Number.isFinite(r)) sum += r;
    }
    return sum;
  }
  return 0;
}

function computeNetVotes(post: HiveBridgePost): number {
  if (post.stats?.total_votes !== undefined && Number.isFinite(post.stats.total_votes)) {
    return post.stats.total_votes;
  }
  if (!post.active_votes) return 0;

  let count = 0;
  for (const vote of post.active_votes) {
    const r = Number(vote.rshares ?? vote.percent ?? 0);
    if (r > 0) count++;
    else if (r < 0) count--;
  }
  return count;
}

function resolveVisibility(post: HiveBridgePost): CommentVisibility {
  if (post.stats?.gray === true || post.stats?.hide === true) {
    return "muted";
  }
  if (DELETED_BODIES.has(post.body.trim().toLowerCase())) {
    return "deleted";
  }
  return "visible";
}

function compareNodes(a: CommentNode, b: CommentNode, sort: SortOrder): number {
  if (sort === "newest") {
    if (b.createdMs !== a.createdMs) return b.createdMs - a.createdMs;
    return a.key.localeCompare(b.key);
  }
  if (sort === "votes") {
    if (b.netVotes !== a.netVotes) return b.netVotes - a.netVotes;
    if (b.netRshares !== a.netRshares) return b.netRshares - a.netRshares;
    if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
    return a.key.localeCompare(b.key);
  }
  // Default: "oldest"
  if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
  return a.key.localeCompare(b.key);
}

/**
 * Converts a flat `bridge.get_discussion` dictionary into a moderated, sorted,
 * depth-clamped nested comment tree.
 */
export function buildCommentTree(
  posts: Record<string, HiveBridgePost>,
  options: BuildTreeOptions
): CommentTreeResult {
  const minRep = options.minRep ?? DEFAULT_MIN_REP;
  const sort = options.sort ?? "oldest";
  const sortReplies = options.sortReplies ?? false;
  const maxVisualDepth = options.maxVisualDepth ?? DEFAULT_MAX_VISUAL_DEPTH;

  const anchorKey = canonicalKey(options.anchorAuthor, options.anchorPermlink);
  let anchor: AnchorMetadata | null = null;

  const rawNodes = new Map<string, { node: CommentNode; parentKey: string }>();

  for (const post of Object.values(posts)) {
    const key = canonicalKey(post.author, post.permlink);

    if (key === anchorKey) {
      const meta: AnchorMetadata = {
        author: post.author.toLowerCase(),
        permlink: post.permlink.toLowerCase(),
        children: post.children,
        isPaidout: Boolean(post.is_paidout),
        createdMs: parseHiveTimestamp(post.created),
      };
      if (post.community) {
        meta.community = post.community;
      }
      anchor = meta;
      continue;
    }

    const visibility = resolveVisibility(post);
    const reputation = normalizeReputation(post.author_reputation);
    const parentKey = canonicalKey(post.parent_author, post.parent_permlink);

    const node: CommentNode = {
      key,
      author: post.author.toLowerCase(),
      permlink: post.permlink.toLowerCase(),
      parentAuthor: post.parent_author.toLowerCase(),
      parentPermlink: post.parent_permlink.toLowerCase(),
      body: visibility === "visible" ? post.body : "",
      createdMs: parseHiveTimestamp(post.created),
      reputation,
      netVotes: computeNetVotes(post),
      netRshares: computeNetRshares(post),
      collapsedByRep: visibility === "visible" && reputation < minRep,
      visibility,
      depth: 0,
      visualDepth: 0,
      isOrphan: false,
      replies: [],
    };

    rawNodes.set(key, { node, parentKey });
  }

  // Link parent -> children while guarding against self-links and cycles.
  const roots: CommentNode[] = [];

  const createsCycle = (childKey: string, startParentKey: string): boolean => {
    let cursor: string | undefined = startParentKey;
    const seen = new Set<string>([childKey]);
    while (cursor && cursor !== anchorKey) {
      if (seen.has(cursor)) return true;
      seen.add(cursor);
      cursor = rawNodes.get(cursor)?.parentKey;
    }
    return false;
  };

  for (const [key, entry] of rawNodes.entries()) {
    const { node, parentKey } = entry;

    if (parentKey === anchorKey) {
      roots.push(node);
      continue;
    }

    const parentEntry = rawNodes.get(parentKey);
    if (parentEntry && !createsCycle(key, parentKey)) {
      parentEntry.node.replies.push(node);
    } else {
      // Missing parent (truncated Hivemind response) or cyclic reference -> promote cleanly.
      node.isOrphan = true;
      roots.push(node);
    }
  }

  let visibleCount = 0;
  let hiddenCount = 0;

  // Prune muted/deleted leaves, assign depths, and sort recursively.
  const finalize = (nodes: CommentNode[], depth: number): CommentNode[] => {
    const kept: CommentNode[] = [];

    for (const node of nodes) {
      node.depth = depth;
      node.visualDepth = Math.min(depth, maxVisualDepth);
      node.replies = finalize(node.replies, depth + 1);

      if (node.visibility === "visible") {
        visibleCount++;
        kept.push(node);
      } else {
        hiddenCount++;
        // Keep muted/deleted node ONLY as an inert placeholder if visible descendants exist.
        if (node.replies.length > 0) {
          kept.push(node);
        }
      }
    }

    const effectiveSort: SortOrder = depth === 0 || sortReplies ? sort : "oldest";
    kept.sort((a, b) => compareNodes(a, b, effectiveSort));
    return kept;
  };

  const comments = finalize(roots, 0);

  return {
    anchor,
    comments,
    visibleCount,
    hiddenCount,
  };
}
