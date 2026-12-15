export type SignerProviderId = "fire-hive" | "keychain" | "peakvault" | "uwp" | "hiveauth";

/**
 * Strictly Posting-authority operations allowed by Hivequs.
 * Active/Owner operations are unrepresentable at the type level and rejected at runtime.
 */
export type HiveCommentOperation = [
  "comment",
  {
    parent_author: string;
    parent_permlink: string;
    author: string;
    permlink: string;
    title: string;
    body: string;
    json_metadata: string;
  },
];

export type HiveCommentOptionsOperation = [
  "comment_options",
  {
    author: string;
    permlink: string;
    max_accepted_payout: string;
    percent_hbd: number;
    allow_votes: boolean;
    allow_curation_rewards: boolean;
    extensions: unknown[];
  },
];

export type HiveVoteOperation = [
  "vote",
  {
    voter: string;
    author: string;
    permlink: string;
    weight: number;
  },
];

export type HiveCustomJsonOperation = [
  "custom_json",
  {
    required_auths: [];
    required_posting_auths: [string];
    id: "community";
    json: string;
  },
];

export type HivePostingOperation =
  | HiveCommentOperation
  | HiveCommentOptionsOperation
  | HiveVoteOperation
  | HiveCustomJsonOperation;

export interface BroadcastResult {
  txId: string;
  provider: SignerProviderId;
}

export interface ChallengeSignatureResult {
  /** Canonical 130-character lowercase hex recoverable secp256k1 signature. */
  signature: string;
  message: string;
  publicKey?: string;
}

export interface AuthSession {
  username: string;
  provider: SignerProviderId;
  /** Optional Fire Hive / Keychain challenge signature captured on sign-in. */
  signature?: string;
  /** Session expiry timestamp (epoch ms). */
  expiresAt: number;
}

export interface HiveAuthWaitEvent {
  uuid: string;
  expire: number;
  uri: string;
}

export interface SignerConnectOptions {
  /** Optional callback used by HiveAuth to display QR/deep-link while waiting for phone approval. */
  onAuthWait?: (event: HiveAuthWaitEvent) => void;
  signal?: AbortSignal;
}

export interface HiveSignerAdapter {
  readonly id: SignerProviderId;
  readonly label: string;
  readonly isMobileRemote?: boolean;
  isAvailable(): boolean;
  /**
   * Authenticates `username` via Posting-key buffer challenge (`requestSignBuffer`)
   * or remote PKSA handshake. Never requests Active or Owner keys.
   */
  connect(username: string, options?: SignerConnectOptions): Promise<AuthSession>;
  /**
   * Signs and broadcasts one or more strictly Posting-authority operations.
   */
  broadcastPosting(
    username: string,
    operations: readonly HivePostingOperation[],
    options?: SignerConnectOptions
  ): Promise<BroadcastResult>;
  disconnect?(): void;
}

export const HEX_SIG_130_RE = /^[0-9a-f]{130}$/;

/**
 * Validates that a signature matches Fire Hive Login / Keychain / dhive's
 * 130-character lowercase hexadecimal recoverable ECDSA format.
 */
export function assertCanonicalHexSignature(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new Error("Signer did not return a signature string.");
  }
  const normalized = raw.trim().toLowerCase();
  if (!HEX_SIG_130_RE.test(normalized)) {
    throw new Error(
      `Invalid signature format: expected 130 lowercase hex characters, received length ${String(normalized.length)}.`
    );
  }
  return normalized;
}

/**
 * Builds the deterministic UTF-8 canonical login message signed by
 * Fire Hive Key Signer / Keychain (`SHA-256(UTF-8(canonical_message))`).
 */
export function buildCanonicalLoginMessage(username: string, origin: string, expiresAtMs: number): string {
  const cleanUser = username.trim().replace(/^@/, "").toLowerCase();
  return [
    "hivequs-auth-v1",
    `account:${cleanUser}`,
    `origin:${origin}`,
    `expires:${String(Math.floor(expiresAtMs / 1000))}`,
  ].join("\n");
}

/**
 * Translates noisy Hive blockchain / wallet errors into concise user-facing messages.
 */
export function formatHiveBroadcastError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes("cancel") || lower.includes("reject") || lower.includes("denied")) {
    return "Signature request was cancelled in your wallet.";
  }
  if (lower.includes("does not support") || lower.includes("unsupported")) {
    return "This wallet extension does not support transaction broadcasting. Use Hive Keychain, Peak Vault, or HiveAuth to post comments.";
  }
  if (lower.includes("3 seconds") || lower.includes("comment_interval") || lower.includes("min_reply_interval")) {
    return "Hive requires a 3-second cooldown between comments. Please wait a moment and retry.";
  }
  if (lower.includes("bandwidth") || lower.includes("rc_manabar") || lower.includes("resource credit")) {
    return "Insufficient Hive Resource Credits (RC) to broadcast right now.";
  }
  if (lower.includes("permlink") && lower.includes("exist")) {
    return "A comment with this permlink already exists on chain. Please retry.";
  }
  if (lower.includes("authority") || lower.includes("missing required posting")) {
    return "Posting authority mismatch. Check that you selected the right Hive account in your signer.";
  }
  if (lower.includes("429") || lower.includes("rate limit") || lower.includes("quota")) {
    return "Rate or quota limit reached. Please wait briefly before retrying.";
  }
  return raw || "Broadcast failed.";
}
