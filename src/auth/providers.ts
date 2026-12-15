import type { HiveRpcClient } from "../rpc/client";
import { assertPostingOnlyOperations } from "./operations";
import {
  assertCanonicalHexSignature,
  buildCanonicalLoginMessage,
  type AuthSession,
  type BroadcastResult,
  type HivePostingOperation,
  type HiveSignerAdapter,
  type SignerProviderId,
} from "./types";

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

interface KeychainCallbackResponse {
  success?: boolean;
  result?: unknown;
  message?: string;
  error?: unknown;
  publicKey?: string;
  data?: {
    id?: string;
    tx_id?: string;
    signature?: string;
  };
}

type KeychainCallback = (res: KeychainCallbackResponse) => void;

/**
 * Wire surface shared by Fire Hive Key Signer, Hive Keychain, Peak Vault, and Hive UWP.
 * Methods may either invoke the trailing callback OR return a Promise.
 */
export interface BrowserHiveProvider {
  requestHandshake?: (cb?: () => void) => void | Promise<unknown>;
  requestSignBuffer?: (
    account: string,
    message: string,
    keyType: "Posting" | "posting",
    cb?: KeychainCallback,
    rpc?: string | null,
    title?: string
  ) => void | Promise<unknown>;
  requestBroadcast?: (
    account: string,
    operations: readonly HivePostingOperation[],
    keyType: "Posting" | "posting",
    cb?: KeychainCallback,
    rpc?: string | null
  ) => void | Promise<unknown>;
  /** Optional sign-only contract for Fire Hive Key Signer (returns signed tx object). */
  requestSignTx?: (
    account: string,
    tx: Record<string, unknown>,
    keyType: "Posting" | "posting",
    cb?: KeychainCallback
  ) => void | Promise<unknown>;
}

declare global {
  interface Window {
    fireHiveSigner?: BrowserHiveProvider;
    fire_hive_signer?: BrowserHiveProvider;
    hive_keychain?: BrowserHiveProvider;
    peakvault?: BrowserHiveProvider;
    hive?: BrowserHiveProvider;
  }
}

function isThenable(val: unknown): val is PromiseLike<unknown> {
  return (
    val !== null &&
    (typeof val === "object" || typeof val === "function") &&
    "then" in val &&
    typeof (val as { then?: unknown }).then === "function"
  );
}

function invokeHybridWalletCall(
  fn: (cb: KeychainCallback) => void | Promise<unknown>
): Promise<KeychainCallbackResponse> {
  return new Promise((resolve, reject) => {
    let settled = false;

    const finish = (raw: unknown): void => {
      if (settled) return;
      settled = true;

      if (raw !== null && typeof raw === "object") {
        // S-1: strict confirmation, single branch. A response without
        // `success: true` is not a confirmation — including wallets that only
        // set `error` (e.g. {error: "user rejected"}), which used to be
        // resolved as success and made a rejected transaction look posted.
        const resp = raw as KeychainCallbackResponse;
        if (resp.success !== true) {
          const fallback =
            typeof resp.error === "string" ? resp.error : "Wallet did not confirm the transaction.";
          const msg =
            typeof resp.message === "string" && resp.message.trim().length > 0
              ? resp.message
              : fallback;
          reject(new Error(msg));
          return;
        }
        resolve(resp);
        return;
      }

      if (typeof raw === "string") {
        resolve({ success: true, result: raw });
        return;
      }

      // S-2: primitives (null/undefined/false/numbers) are not confirmations.
      reject(new Error("Wallet returned an invalid response."));
    };

    try {
      const maybePromise = fn((cbRes) => {
        finish(cbRes);
      });
      if (isThenable(maybePromise)) {
        maybePromise.then(
          (val) => {
            finish(val);
          },
          (err: unknown) => {
            if (!settled) {
              settled = true;
              reject(err instanceof Error ? err : new Error(String(err)));
            }
          }
        );
      }
    } catch (err) {
      // Promise settle calls are idempotent: a second reject after a prior
      // finish() is a harmless no-op, so no settled re-check is needed here.
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function extractSignature(resp: KeychainCallbackResponse): string {
  if (typeof resp.result === "string") return resp.result;
  if (resp.result && typeof resp.result === "object") {
    const r = resp.result as { signature?: unknown; sig?: unknown; result?: unknown };
    if (typeof r.signature === "string") return r.signature;
    if (typeof r.sig === "string") return r.sig;
    if (typeof r.result === "string") return r.result;
  }
  if (typeof resp.data?.signature === "string") return resp.data.signature;
  throw new Error("Wallet did not return a signature.");
}

/**
 * True when a wallet rejected a method because it does not implement it
 * (e.g. Fire Hive Login's Keychain-compatible shim answers a raw `broadcast`
 * request with `Fire Hive Login does not support "broadcast".`). User denials
 * and network failures do NOT match — those must surface, not trigger a
 * fallback that re-prompts the wallet.
 */
function isUnsupportedMethodError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /does not support|unsupported/i.test(msg);
}

function extractTxId(resp: KeychainCallbackResponse): string {
  if (typeof resp.result === "string") return resp.result;
  if (resp.result && typeof resp.result === "object") {
    const r = resp.result as { id?: unknown; tx_id?: unknown };
    if (typeof r.id === "string") return r.id;
    if (typeof r.tx_id === "string") return r.tx_id;
  }
  if (typeof resp.data?.id === "string") return resp.data.id;
  if (typeof resp.data?.tx_id === "string") return resp.data.tx_id;
  return "";
}

function computeTaposFromHeadBlock(headBlockNumber: number, headBlockId: string): {
  ref_block_num: number;
  ref_block_prefix: number;
} {
  const ref_block_num = headBlockNumber & 0xffff;
  // Little-endian uint32 at byte offset 4 (hex chars 8..16) of head_block_id.
  const b0 = Number.parseInt(headBlockId.slice(8, 10), 16);
  const b1 = Number.parseInt(headBlockId.slice(10, 12), 16);
  const b2 = Number.parseInt(headBlockId.slice(12, 14), 16);
  const b3 = Number.parseInt(headBlockId.slice(14, 16), 16);
  const ref_block_prefix = ((b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0);
  return { ref_block_num, ref_block_prefix };
}

function createBrowserAdapter(args: {
  id: Exclude<SignerProviderId, "hiveauth">;
  label: string;
  keyType: "Posting" | "posting";
  getProvider: () => BrowserHiveProvider | undefined;
  rpc?: HiveRpcClient;
  strictHexSignature?: boolean;
}): HiveSignerAdapter {
  return {
    id: args.id,
    label: args.label,
    isAvailable(): boolean {
      const provider = args.getProvider();
      return Boolean(
        provider &&
          (typeof provider.requestBroadcast === "function" ||
            typeof provider.requestSignTx === "function")
      );
    },

    async connect(username: string): Promise<AuthSession> {
      const provider = args.getProvider();
      if (!provider) {
        throw new Error(`${args.label} is not available in this browser.`);
      }

      const cleanUser = username.trim().replace(/^@/, "").toLowerCase();
      if (!cleanUser) {
        throw new Error("Enter your Hive username.");
      }

      const expiresAt = Date.now() + SESSION_TTL_MS;
      const origin = typeof window !== "undefined" ? window.location.origin : "https://localhost";
      const canonicalMsg = buildCanonicalLoginMessage(cleanUser, origin, expiresAt);

      if (typeof provider.requestSignBuffer === "function") {
        const signBuffer = provider.requestSignBuffer;
        const resp = await invokeHybridWalletCall((cb) =>
          // Explicit receiver binding: extracted methods lose `this` in strict
          // mode, which crashes real class-based wallet instances.
          signBuffer.call(provider, cleanUser, canonicalMsg, args.keyType, cb, null, "Sign in to Hivequs")
        );
        const rawSig = extractSignature(resp);
        const signature = args.strictHexSignature
          ? assertCanonicalHexSignature(rawSig)
          : rawSig.trim().toLowerCase();

        return {
          username: cleanUser,
          provider: args.id,
          signature,
          expiresAt,
        };
      }

      // Fallback for minimal providers implementing requestBroadcast only.
      return {
        username: cleanUser,
        provider: args.id,
        expiresAt,
      };
    },

    async broadcastPosting(
      username: string,
      operations: readonly HivePostingOperation[]
    ): Promise<BroadcastResult> {
      assertPostingOnlyOperations(operations);

      const provider = args.getProvider();
      if (!provider) {
        throw new Error(`${args.label} is not available in this browser.`);
      }

      const cleanUser = username.trim().replace(/^@/, "").toLowerCase();

      /**
       * Sign-only path: the wallet signs a TAPOS-stamped transaction, this site
       * broadcasts it through its own RPC client. Used directly by sign-only
       * wallets and automatically when a wallet refuses raw `broadcast`.
       */
      const broadcastViaSignTx = async (): Promise<BroadcastResult> => {
        if (typeof provider.requestSignTx !== "function" || !args.rpc) {
          throw new Error(`${args.label} does not support Posting transaction broadcasts.`);
        }
        const requestSignTx = provider.requestSignTx;
        const dgp = await args.rpc.getDynamicGlobalProperties();
        const { ref_block_num, ref_block_prefix } = computeTaposFromHeadBlock(
          dgp.head_block_number,
          dgp.head_block_id
        );
        const expiration = new Date(Date.parse(`${dgp.time}Z`) + 60_000)
          .toISOString()
          .slice(0, 19);

        const unsignedTx: Record<string, unknown> = {
          ref_block_num,
          ref_block_prefix,
          expiration,
          operations,
          extensions: [],
        };

        const signedResp = await invokeHybridWalletCall((cb) =>
          requestSignTx.call(provider, cleanUser, unsignedTx, args.keyType, cb)
        );

        const signedTx =
          signedResp.result && typeof signedResp.result === "object"
            ? (signedResp.result as Record<string, unknown>)
            : null;
        if (!signedTx) {
          throw new Error(`${args.label} did not return a signed transaction object.`);
        }

        const broadcast = await args.rpc.broadcastSignedTransaction(signedTx);
        // S-1 parity: a broadcast with no id is not a confirmation.
        if (broadcast.id.trim().length === 0) {
          throw new Error(`${args.label} broadcast returned no transaction id.`);
        }
        return {
          txId: broadcast.id,
          provider: args.id,
        };
      };

      if (typeof provider.requestBroadcast === "function") {
        const requestBroadcast = provider.requestBroadcast;
        let resp: KeychainCallbackResponse;
        try {
          resp = await invokeHybridWalletCall((cb) =>
            requestBroadcast.call(provider, cleanUser, operations, args.keyType, cb)
          );
        } catch (err) {
          // Branch A fallback: Keychain-wire wallets that refuse raw `broadcast`
          // (e.g. Fire Hive Login) usually still sign transactions — sign with
          // the wallet, broadcast through the site's own RPC. Anything else
          // (user denial, RPC failure) surfaces unchanged.
          if (!isUnsupportedMethodError(err)) throw err;
          return broadcastViaSignTx();
        }
        // S-1: an explicit success flag AND a non-empty transaction id are both
        // required — a resolved-but-unconfirmed wallet reply must never look
        // like a posted comment. (The success-flag check lives in
        // invokeHybridWalletCall; this one catches {success:true} with a
        // missing/empty tx id.)
        const txId = extractTxId(resp);
        if (txId.trim().length === 0) {
          throw new Error("Wallet returned no transaction id.");
        }
        return {
          txId,
          provider: args.id,
        };
      }

      // Sign-only wallets (e.g. Fire Hive Key Signer exposing requestSignTx without built-in RPC).
      return broadcastViaSignTx();
    },
  };
}

/** Custom signers registered at runtime via `window.Hivequs.registerSigner(adapter)`. */
const customSigners = new Map<SignerProviderId, HiveSignerAdapter>();

export function registerCustomSigner(adapter: HiveSignerAdapter): void {
  customSigners.set(adapter.id, adapter);
}

export function getRegisteredSigners(rpc?: HiveRpcClient): HiveSignerAdapter[] {
  const defaults: HiveSignerAdapter[] = [
    createBrowserAdapter({
      id: "fire-hive",
      label: "Fire Hive Key Signer",
      keyType: "Posting",
      getProvider: () =>
        typeof window !== "undefined"
          ? (window.fireHiveSigner ?? window.fire_hive_signer)
          : undefined,
      ...(rpc ? { rpc } : {}),
      strictHexSignature: true,
    }),
    createBrowserAdapter({
      id: "keychain",
      label: "Hive Keychain",
      keyType: "Posting",
      getProvider: () => (typeof window !== "undefined" ? window.hive_keychain : undefined),
      strictHexSignature: true,
      ...(rpc ? { rpc } : {}),
    }),
    createBrowserAdapter({
      id: "peakvault",
      label: "Peak Vault",
      keyType: "posting",
      getProvider: () => (typeof window !== "undefined" ? window.peakvault : undefined),
      ...(rpc ? { rpc } : {}),
    }),
    createBrowserAdapter({
      id: "uwp",
      label: "Hive Wallet (UWP)",
      keyType: "Posting",
      getProvider: () => (typeof window !== "undefined" ? window.hive : undefined),
      ...(rpc ? { rpc } : {}),
    }),
  ];

  const byId = new Map<SignerProviderId, HiveSignerAdapter>();
  for (const adapter of defaults) {
    byId.set(adapter.id, adapter);
  }
  for (const [id, adapter] of customSigners.entries()) {
    byId.set(id, adapter);
  }
  return Array.from(byId.values());
}

const AUTH_STORAGE_KEY = "hivequs:session";

function safeSessionStorage(): Storage | undefined {
  try {
    return typeof globalThis.sessionStorage !== "undefined" ? globalThis.sessionStorage : undefined;
  } catch {
    return undefined;
  }
}

export function loadSavedSession(): AuthSession | null {
  const storage = safeSessionStorage();
  try {
    const raw = storage?.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      typeof parsed.username === "string" &&
      typeof parsed.provider === "string" &&
      typeof parsed.expiresAt === "number" &&
      parsed.expiresAt > Date.now()
    ) {
      return parsed as AuthSession;
    }
    storage?.removeItem(AUTH_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

export function saveSession(session: AuthSession | null): void {
  const storage = safeSessionStorage();
  try {
    if (!session) {
      storage?.removeItem(AUTH_STORAGE_KEY);
      return;
    }
    // Never persist private keys, HiveAuth AES keys, or the replayable signed
    // login challenge: storage holds only identity + provider + expiry.
    const { username, provider, expiresAt } = session;
    storage?.setItem(AUTH_STORAGE_KEY, JSON.stringify({ username, provider, expiresAt }));
  } catch {
    // Ignore storage errors in restricted environments.
  }
}
