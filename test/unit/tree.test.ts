import { describe, expect, it } from "vitest";
import { buildCommentTree, normalizeReputation, parseHiveTimestamp } from "../../src/core/tree";
import type { HiveBridgePost } from "../../src/shared/types";

function post(overrides: Partial<HiveBridgePost> & { author: string; permlink: string }): HiveBridgePost {
  return {
    parent_author: "myblog",
    parent_permlink: "hq-article-1",
    body: "Default comment body",
    created: "2026-12-09T10:00:00",
    depth: 1,
    children: 0,
    author_reputation: 55.2,
    stats: { total_votes: 0 },
    ...overrides,
  };
}

describe("helpers", () => {
  it("parses Hive UTC timestamps without Z suffix", () => {
    expect(parseHiveTimestamp("2026-12-09T10:00:00")).toBe(Date.parse("2026-12-09T10:00:00Z"));
    expect(parseHiveTimestamp("invalid")).toBe(0);
  });

  it("normalizes both Hivemind floats and legacy raw reputation integers", () => {
    expect(normalizeReputation(68.426)).toBe(68.43);
    expect(normalizeReputation(-5.1)).toBe(-5.1);
    expect(normalizeReputation(undefined)).toBe(25);
    // Legacy raw ~1e13 => log10(1e13)=13 => (13-9)*9+25 = 61
    expect(normalizeReputation(10_000_000_000_000)).toBe(61);
  });
});

describe("buildCommentTree", () => {
  it("extracts anchor metadata and builds a nested tree", () => {
    const map: Record<string, HiveBridgePost> = {
      "myblog/hq-article-1": post({
        author: "myblog",
        permlink: "hq-article-1",
        parent_author: "myblog",
        parent_permlink: "hivequs-container-2026",
        community: "hive-123456",
        depth: 0,
        children: 2,
        is_paidout: true,
      }),
      "alice/re-1": post({
        author: "alice",
        permlink: "re-1",
        created: "2026-12-09T10:05:00",
        body: "First comment",
      }),
      "bob/re-2": post({
        author: "bob",
        permlink: "re-2",
        parent_author: "alice",
        parent_permlink: "re-1",
        created: "2026-12-09T10:06:00",
        body: "Reply to Alice",
      }),
    };

    const result = buildCommentTree(map, {
      anchorAuthor: "myblog",
      anchorPermlink: "hq-article-1",
    });

    expect(result.anchor).toEqual({
      author: "myblog",
      permlink: "hq-article-1",
      children: 2,
      isPaidout: true,
      community: "hive-123456",
      createdMs: Date.parse("2026-12-09T10:00:00Z"),
    });
    expect(result.visibleCount).toBe(2);
    expect(result.hiddenCount).toBe(0);
    expect(result.comments).toHaveLength(1);
    expect(result.comments[0]?.author).toBe("alice");
    expect(result.comments[0]?.depth).toBe(0);
    expect(result.comments[0]?.replies[0]?.author).toBe("bob");
    expect(result.comments[0]?.replies[0]?.depth).toBe(1);
  });

  it("prunes muted/deleted leaf comments while preserving placeholders when visible replies exist", () => {
    const map: Record<string, HiveBridgePost> = {
      "myblog/hq-article-1": post({ author: "myblog", permlink: "hq-article-1", depth: 0 }),
      "spammer/muted-leaf": post({
        author: "spammer",
        permlink: "muted-leaf",
        stats: { gray: true },
        body: "Buy scam coins",
      }),
      "user/deleted-leaf": post({
        author: "user",
        permlink: "deleted-leaf",
        body: "   ",
      }),
      "mutedparent/c1": post({
        author: "mutedparent",
        permlink: "c1",
        stats: { hide: true },
        body: "Secret hidden text that must be scrubbed",
      }),
      "goodreply/c2": post({
        author: "goodreply",
        permlink: "c2",
        parent_author: "mutedparent",
        parent_permlink: "c1",
        body: "Valid reply under muted parent",
      }),
    };

    const result = buildCommentTree(map, {
      anchorAuthor: "myblog",
      anchorPermlink: "hq-article-1",
    });

    expect(result.visibleCount).toBe(1);
    expect(result.hiddenCount).toBe(3);
    expect(result.comments).toHaveLength(1);

    const placeholder = result.comments[0];
    expect(placeholder?.key).toBe("mutedparent/c1");
    expect(placeholder?.visibility).toBe("muted");
    expect(placeholder?.body).toBe("");
    expect(placeholder?.replies[0]?.key).toBe("goodreply/c2");
  });

  it("marks comments below minRep as collapsedByRep without hiding them", () => {
    const map: Record<string, HiveBridgePost> = {
      "myblog/hq-article-1": post({ author: "myblog", permlink: "hq-article-1", depth: 0 }),
      "newbie/c1": post({ author: "newbie", permlink: "c1", author_reputation: 24.9 }),
      "veteran/c2": post({ author: "veteran", permlink: "c2", author_reputation: 25 }),
    };

    const result = buildCommentTree(map, {
      anchorAuthor: "myblog",
      anchorPermlink: "hq-article-1",
      minRep: 25,
    });

    expect(result.visibleCount).toBe(2);
    const byAuthor = new Map(result.comments.map((c) => [c.author, c]));
    expect(byAuthor.get("newbie")?.collapsedByRep).toBe(true);
    expect(byAuthor.get("veteran")?.collapsedByRep).toBe(false);
  });

  it("supports oldest, newest, and votes sorting while keeping nested replies chronological", () => {
    const map: Record<string, HiveBridgePost> = {
      "myblog/hq-article-1": post({ author: "myblog", permlink: "hq-article-1", depth: 0 }),
      "a/c1": post({
        author: "a",
        permlink: "c1",
        created: "2026-12-09T10:00:00",
        stats: { total_votes: 2 },
      }),
      "b/c2": post({
        author: "b",
        permlink: "c2",
        created: "2026-12-09T11:00:00",
        stats: { total_votes: 15 },
      }),
      "c/c3": post({
        author: "c",
        permlink: "c3",
        created: "2026-12-09T12:00:00",
        stats: { total_votes: 5 },
      }),
      "r1/reply": post({
        author: "r1",
        permlink: "reply",
        parent_author: "b",
        parent_permlink: "c2",
        created: "2026-12-09T11:05:00",
        stats: { total_votes: 1 },
      }),
      "r2/reply": post({
        author: "r2",
        permlink: "reply",
        parent_author: "b",
        parent_permlink: "c2",
        created: "2026-12-09T11:10:00",
        stats: { total_votes: 50 },
      }),
    };

    const oldest = buildCommentTree(map, {
      anchorAuthor: "myblog",
      anchorPermlink: "hq-article-1",
      sort: "oldest",
    });
    expect(oldest.comments.map((c) => c.author)).toEqual(["a", "b", "c"]);

    const newest = buildCommentTree(map, {
      anchorAuthor: "myblog",
      anchorPermlink: "hq-article-1",
      sort: "newest",
    });
    expect(newest.comments.map((c) => c.author)).toEqual(["c", "b", "a"]);

    const votes = buildCommentTree(map, {
      anchorAuthor: "myblog",
      anchorPermlink: "hq-article-1",
      sort: "votes",
    });
    expect(votes.comments.map((c) => c.author)).toEqual(["b", "c", "a"]);
    // Nested replies under `b` stay chronological by default.
    expect(votes.comments[0]?.replies.map((r) => r.author)).toEqual(["r1", "r2"]);
  });

  it("clamps visualDepth and handles orphans and cyclic parent pointers safely", () => {
    const map: Record<string, HiveBridgePost> = {
      "myblog/hq-article-1": post({ author: "myblog", permlink: "hq-article-1", depth: 0 }),
      "u0/p0": post({ author: "u0", permlink: "p0", parent_author: "myblog", parent_permlink: "hq-article-1" }),
      "u1/p1": post({ author: "u1", permlink: "p1", parent_author: "u0", parent_permlink: "p0" }),
      "u2/p2": post({ author: "u2", permlink: "p2", parent_author: "u1", parent_permlink: "p1" }),
      "u3/p3": post({ author: "u3", permlink: "p3", parent_author: "u2", parent_permlink: "p2" }),
      "orphan/o1": post({ author: "orphan", permlink: "o1", parent_author: "ghost", parent_permlink: "missing" }),
      "cyc1/x": post({ author: "cyc1", permlink: "x", parent_author: "cyc2", parent_permlink: "y" }),
      "cyc2/y": post({ author: "cyc2", permlink: "y", parent_author: "cyc1", parent_permlink: "x" }),
    };

    const result = buildCommentTree(map, {
      anchorAuthor: "myblog",
      anchorPermlink: "hq-article-1",
      maxVisualDepth: 2,
    });

    const chainRoot = result.comments.find((c) => c.author === "u0");
    const depth3 = chainRoot?.replies[0]?.replies[0]?.replies[0];
    expect(depth3?.author).toBe("u3");
    expect(depth3?.depth).toBe(3);
    expect(depth3?.visualDepth).toBe(2);

    const orphan = result.comments.find((c) => c.author === "orphan");
    expect(orphan?.isOrphan).toBe(true);

    // Cycle nodes must not crash or vanish; at least one promotes as orphan root.
    const cycleAuthors = new Set(
      result.comments.flatMap((c) => [c.author, ...c.replies.map((r) => r.author)])
    );
    expect(cycleAuthors.has("cyc1")).toBe(true);
    expect(cycleAuthors.has("cyc2")).toBe(true);
  });
});
