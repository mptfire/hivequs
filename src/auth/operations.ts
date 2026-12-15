import { escapeMarkdownLinkLabel, escapeMarkdownUrl } from "../shared/markdownEscape";
import type {
  HiveCommentOperation,
  HiveCommentOptionsOperation,
  HiveCustomJsonOperation,
  HivePostingOperation,
  HiveVoteOperation,
} from "./types";

const ALLOWED_POSTING_OPS = new Set<string>([
  "comment",
  "comment_options",
  "vote",
  "custom_json",
]);

/**
 * Runtime firewall ensuring Hivequs can NEVER pass an Active/Owner operation
 * (e.g. transfer, account_update, custom_json with required_auths) to any signer.
 */
export function assertPostingOnlyOperations(operations: readonly HivePostingOperation[]): void {
  if (operations.length === 0) {
    throw new Error("Cannot broadcast an empty operation array.");
  }

  for (const op of operations) {
    const [opName, payload] = op;
    if (!ALLOWED_POSTING_OPS.has(opName)) {
      throw new Error(`Operation "${opName}" is forbidden in Hivequs (Posting-only boundary).`);
    }
    if (opName === "custom_json") {
      // Structural widening keeps this a real runtime firewall even though the
      // static type already guarantees these invariants.
      const cj = payload as unknown as { required_auths: unknown[]; id: string };
      if (cj.required_auths.length > 0) {
        throw new Error("custom_json with Active required_auths is forbidden in Hivequs.");
      }
      if (cj.id !== "community") {
        throw new Error(`Unsupported custom_json id "${cj.id}". Only "community" is permitted.`);
      }
    }
  }
}

function randomBase36(len: number): string {
  // Rejection sampling over [0, 216) (216 = 6 * 36) keeps every digit uniform;
  // plain b % 36 would bias digits 0-3 (256 % 36 = 4).
  let out = "";
  while (out.length < len) {
    const bytes = new Uint8Array(len * 2);
    globalThis.crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b < 216) {
        out += (b % 36).toString(36);
        if (out.length === len) break;
      }
    }
  }
  return out;
}

export function generateReplyPermlink(parentAuthor: string): string {
  const cleanParent = parentAuthor
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "hive";
  const ts = Date.now().toString(36);
  const rand = randomBase36(8);
  return `re-${cleanParent}-${ts}-${rand}`;
}

export function buildReplyOperation(args: {
  author: string;
  parentAuthor: string;
  parentPermlink: string;
  body: string;
  canonicalUrl: string;
  permlink?: string;
}): { permlink: string; operation: HiveCommentOperation } {
  const cleanAuthor = args.author.trim().replace(/^@/, "").toLowerCase();
  const cleanParentAuthor = args.parentAuthor.trim().replace(/^@/, "").toLowerCase();
  const cleanParentPermlink = args.parentPermlink.trim().toLowerCase();
  const body = args.body.trim();

  if (!body) {
    throw new Error("Comment body cannot be empty.");
  }

  const permlink = args.permlink ?? generateReplyPermlink(cleanParentAuthor);
  const operation: HiveCommentOperation = [
    "comment",
    {
      parent_author: cleanParentAuthor,
      parent_permlink: cleanParentPermlink,
      author: cleanAuthor,
      permlink,
      title: "",
      body,
      json_metadata: JSON.stringify({
        app: "hivequs/1.0",
        format: "markdown",
        canonical_url: args.canonicalUrl,
      }),
    },
  ];

  assertPostingOnlyOperations([operation]);
  return { permlink, operation };
}

/**
 * Mode B owner-only thread anchor initialization (`comment` + `0.000 HBD` `comment_options`).
 */
export function buildAnchorInitOperations(args: {
  author: string;
  containerPermlink: string;
  articlePermlink: string;
  canonicalUrl: string;
  pageTitle: string;
  allowPayout?: boolean;
}): HivePostingOperation[] {
  const author = args.author.trim().replace(/^@/, "").toLowerCase();
  const containerPermlink = args.containerPermlink.trim().toLowerCase();
  const articlePermlink = args.articlePermlink.trim().toLowerCase();
  // Page titles may contain Markdown metacharacters (often fed by user content,
  // e.g. "<Post Title> — Blog"). Escape before embedding into the link label so
  // the published anchor body cannot gain attacker-chosen structure.
  const rawTitle = args.pageTitle.trim().slice(0, 200);
  const bodyTitle = escapeMarkdownLinkLabel(rawTitle) || args.canonicalUrl;
  const safeTitle = rawTitle || args.canonicalUrl;

  if (!containerPermlink) {
    throw new Error("Container permlink is required to initialize a Mode B thread.");
  }

  const commentOp: HiveCommentOperation = [
    "comment",
    {
      parent_author: author,
      parent_permlink: containerPermlink,
      author,
      permlink: articlePermlink,
      title: "",
      body: [
        `Discussion thread for **[${bodyTitle}](${escapeMarkdownUrl(args.canonicalUrl)})**`,
        "",
        `Anchored by Hivequs · Canonical URL: \`${args.canonicalUrl}\``,
      ].join("\n"),
      json_metadata: JSON.stringify({
        app: "hivequs/1.0",
        format: "markdown",
        tags: ["hivequs"],
        canonical_url: args.canonicalUrl,
        hivequs: {
          schema: 1,
          type: "anchor",
          url: args.canonicalUrl,
          title: safeTitle,
        },
      }),
    },
  ];

  const ops: HivePostingOperation[] = [commentOp];
  if (!args.allowPayout) {
    const optionsOp: HiveCommentOptionsOperation = [
      "comment_options",
      {
        author,
        permlink: articlePermlink,
        max_accepted_payout: "0.000 HBD",
        percent_hbd: 10000,
        allow_votes: true,
        allow_curation_rewards: true,
        extensions: [],
      },
    ];
    ops.push(optionsOp);
  }

  assertPostingOnlyOperations(ops);
  return ops;
}

export function buildVoteOperation(args: {
  voter: string;
  author: string;
  permlink: string;
  /** Weight from -10000 to 10000 (10000 = 100% upvote). */
  weight?: number;
}): HiveVoteOperation {
  const rawWeight = args.weight ?? 10000;
  const clamped = Math.max(-10000, Math.min(10000, Math.round(rawWeight)));
  const op: HiveVoteOperation = [
    "vote",
    {
      voter: args.voter.trim().replace(/^@/, "").toLowerCase(),
      author: args.author.trim().replace(/^@/, "").toLowerCase(),
      permlink: args.permlink.trim().toLowerCase(),
      weight: clamped,
    },
  ];
  assertPostingOnlyOperations([op]);
  return op;
}

/**
 * Hivemind Community `mutePost` operation (owner/mod per-comment moderation).
 */
export function buildCommunityMuteOperation(args: {
  moderator: string;
  community: string;
  targetAuthor: string;
  targetPermlink: string;
  notes?: string;
}): HiveCustomJsonOperation {
  const moderator = args.moderator.trim().replace(/^@/, "").toLowerCase();
  const community = args.community.trim().toLowerCase();
  const targetAuthor = args.targetAuthor.trim().replace(/^@/, "").toLowerCase();
  const targetPermlink = args.targetPermlink.trim().toLowerCase();
  const notes = (args.notes ?? "Muted by site moderator").trim().slice(0, 120);

  if (!/^hive-\d{6}$/.test(community)) {
    throw new Error(`Invalid Hive community id "${community}". Expected format "hive-123456".`);
  }

  const op: HiveCustomJsonOperation = [
    "custom_json",
    {
      required_auths: [],
      required_posting_auths: [moderator],
      id: "community",
      json: JSON.stringify([
        "mutePost",
        {
          community,
          account: targetAuthor,
          permlink: targetPermlink,
          notes,
        },
      ]),
    },
  ];

  assertPostingOnlyOperations([op]);
  return op;
}
