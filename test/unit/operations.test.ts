import { describe, expect, it } from "vitest";
import {
  assertPostingOnlyOperations,
  buildAnchorInitOperations,
  buildCommunityMuteOperation,
  buildReplyOperation,
  buildVoteOperation,
  generateReplyPermlink,
} from "../../src/auth/operations";
import type { HivePostingOperation } from "../../src/auth/types";

describe("assertPostingOnlyOperations firewall", () => {
  it("rejects empty arrays, Active/Owner ops, non-empty required_auths, and non-community custom_json", () => {
    expect(() => assertPostingOnlyOperations([])).toThrow(/empty operation array/i);

    const transferOp = [
      "transfer",
      { from: "alice", to: "eve", amount: "10.000 HIVE", memo: "" },
    ] as unknown as HivePostingOperation;
    expect(() => assertPostingOnlyOperations([transferOp])).toThrow(/forbidden/i);

    const accountUpdateOp = [
      "account_update",
      { account: "alice" },
    ] as unknown as HivePostingOperation;
    expect(() => assertPostingOnlyOperations([accountUpdateOp])).toThrow(/forbidden/i);

    const activeCustomJson = [
      "custom_json",
      {
        required_auths: ["alice"],
        required_posting_auths: [],
        id: "community",
        json: "[]",
      },
    ] as unknown as HivePostingOperation;
    expect(() => assertPostingOnlyOperations([activeCustomJson])).toThrow(/Active required_auths/i);

    const arbitraryCustomJson = [
      "custom_json",
      {
        required_auths: [],
        required_posting_auths: ["alice"],
        id: "ssc-mainnet-hive",
        json: "{}",
      },
    ] as unknown as HivePostingOperation;
    expect(() => assertPostingOnlyOperations([arbitraryCustomJson])).toThrow(
      /Only "community" is permitted/i
    );
  });
});

describe("operation builders", () => {
  it("builds valid Hive reply permlinks and comment operations", () => {
    const perm = generateReplyPermlink("Alice.Hive_01");
    expect(perm).toMatch(/^re-alice-hive-01-[a-z0-9]+-[a-z0-9]{4}$/);
    expect(perm.length).toBeLessThanOrEqual(255);

    const { permlink, operation } = buildReplyOperation({
      author: "@Bob",
      parentAuthor: "@MyBlog",
      parentPermlink: "HQ-Post-1",
      body: "  Nice write-up!  ",
      canonicalUrl: "https://example.com/posts/1",
    });

    expect(operation[0]).toBe("comment");
    expect(operation[1].author).toBe("bob");
    expect(operation[1].parent_author).toBe("myblog");
    expect(operation[1].parent_permlink).toBe("hq-post-1");
    expect(operation[1].permlink).toBe(permlink);
    expect(operation[1].body).toBe("Nice write-up!");
    expect(JSON.parse(operation[1].json_metadata) as Record<string, unknown>).toMatchObject({
      app: "hivequs/1.0",
      canonical_url: "https://example.com/posts/1",
    });

    expect(() =>
      buildReplyOperation({
        author: "bob",
        parentAuthor: "myblog",
        parentPermlink: "p1",
        body: "   ",
        canonicalUrl: "https://example.com/posts/1",
      })
    ).toThrow(/empty/i);
  });

  it("builds Mode B anchor init with 0.000 HBD comment_options by default", () => {
    const ops = buildAnchorInitOperations({
      author: "myblog",
      containerPermlink: "hivequs-container-2026",
      articlePermlink: "hq-hello-12345678",
      canonicalUrl: "https://example.com/hello",
      pageTitle: "Hello",
    });

    expect(ops).toHaveLength(2);
    expect(ops[0]?.[0]).toBe("comment");
    expect(ops[1]?.[0]).toBe("comment_options");
    if (ops[1]?.[0] === "comment_options") {
      expect(ops[1][1].max_accepted_payout).toBe("0.000 HBD");
    }

    const withPayout = buildAnchorInitOperations({
      author: "myblog",
      containerPermlink: "hivequs-container-2026",
      articlePermlink: "hq-hello-12345678",
      canonicalUrl: "https://example.com/hello",
      pageTitle: "Hello",
      allowPayout: true,
    });
    expect(withPayout).toHaveLength(1);
  });

  it("clamps vote weights to [-10000, 10000]", () => {
    expect(
      buildVoteOperation({ voter: "a", author: "b", permlink: "p", weight: 25000 })[1].weight
    ).toBe(10000);
    expect(
      buildVoteOperation({ voter: "a", author: "b", permlink: "p", weight: -99999 })[1].weight
    ).toBe(-10000);
  });

  it("validates community ID format and builds mutePost custom_json", () => {
    expect(() =>
      buildCommunityMuteOperation({
        moderator: "myblog",
        community: "not-a-community",
        targetAuthor: "spammer",
        targetPermlink: "re-1",
      })
    ).toThrow(/Invalid Hive community id/i);

    const op = buildCommunityMuteOperation({
      moderator: "@MyBlog",
      community: "hive-123456",
      targetAuthor: "@Spammer",
      targetPermlink: "re-1",
      notes: "Spam link",
    });

    expect(op[0]).toBe("custom_json");
    expect(op[1].required_auths).toEqual([]);
    expect(op[1].required_posting_auths).toEqual(["myblog"]);
    expect(JSON.parse(op[1].json) as unknown).toEqual([
      "mutePost",
      {
        community: "hive-123456",
        account: "spammer",
        permlink: "re-1",
        notes: "Spam link",
      },
    ]);
  });
});
