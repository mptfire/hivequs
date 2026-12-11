export type SortOrder = "oldest" | "newest" | "votes";

export interface HivePostStats {
  gray?: boolean;
  hide?: boolean;
  flag_weight?: number;
  total_votes?: number;
  is_pinned?: boolean;
}

/**
 * Subset of Hivemind `bridge.get_discussion` entry fields used by Hivequs.
 */
export interface HiveBridgePost {
  post_id?: number;
  author: string;
  permlink: string;
  parent_author: string;
  parent_permlink: string;
  title?: string;
  body: string;
  created: string; // ISO-8601 without Z (UTC), e.g. "2026-12-09T18:30:00"
  updated?: string;
  depth: number;
  children: number;
  net_rshares?: number | string;
  author_reputation?: number | string;
  is_paidout?: boolean;
  community?: string;
  community_title?: string;
  stats?: HivePostStats;
  active_votes?: ReadonlyArray<{
    voter: string;
    rshares?: number | string;
    percent?: number;
  }>;
  json_metadata?: Record<string, unknown> | string;
}

export interface HivePostHeader {
  author: string;
  permlink: string;
  category?: string;
  depth?: number;
  children?: number;
}

export type DiscussionStatus = "ok" | "uninitialized";

export interface DiscussionResult {
  status: DiscussionStatus;
  endpoint: string;
  posts: Record<string, HiveBridgePost>;
  /** True when discussion size is close to Hivemind's 2,000-reply limit. */
  approachingReplyCap: boolean;
}

export type CommentVisibility = "visible" | "muted" | "deleted";

export interface CommentNode {
  /** Canonical Hive key: `${author}/${permlink}` (lowercased). */
  key: string;
  author: string;
  permlink: string;
  parentAuthor: string;
  parentPermlink: string;
  /** Raw Markdown body (empty string for muted/deleted structural placeholders). */
  body: string;
  /** UTC epoch milliseconds parsed from Hive's UTC timestamp. */
  createdMs: number;
  /** Normalized human-readable Hive reputation (e.g. 68.4). */
  reputation: number;
  /** Net upvote count derived from `stats.total_votes` or `active_votes`. */
  netVotes: number;
  /** Net rshares for vote-weighted tie-breaking. */
  netRshares: number;
  /** True when the comment should be rendered collapsed behind a low-rep toggle. */
  collapsedByRep: boolean;
  visibility: CommentVisibility;
  /** True nesting depth under the article anchor (0 = direct reply to anchor). */
  depth: number;
  /** Indentation depth clamped to `maxVisualDepth`. */
  visualDepth: number;
  /** True if the parent post was missing from the discussion map. */
  isOrphan: boolean;
  /** Nested child replies. */
  replies: CommentNode[];
}

export interface AnchorMetadata {
  author: string;
  permlink: string;
  children: number;
  isPaidout: boolean;
  community?: string;
  createdMs: number;
}

export interface CommentTreeResult {
  anchor: AnchorMetadata | null;
  comments: CommentNode[];
  /** Count of visible (non-muted, non-deleted) comments in the tree. */
  visibleCount: number;
  /** Count of muted/deleted entries pruned or replaced with placeholders. */
  hiddenCount: number;
}
