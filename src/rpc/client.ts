import type { DiscussionResult, HiveBridgePost, HivePostHeader } from "../shared/types";

export const DEFAULT_HIVE_RPC_ENDPOINTS: readonly string[] = [
  "https://api.hive.blog",
  "https://api.deathwing.me",
  "https://techcoderx.com",
];

export const RPC_STORAGE_KEY = "hivequs:rpc";
export const HIVEMIND_REPLY_CAP_WARNING = 1_950;
const DEFAULT_TIMEOUT_MS = 6_000;

interface JsonRpcErrorPayload {
  code: number;
  message: string;
  data?: unknown;
}

interface JsonRpcResponse<T> {
  jsonrpc?: string;
  id?: number | string | null;
  result?: T;
  error?: JsonRpcErrorPayload;
}

export interface HiveRpcClientOptions {
  endpoints?: readonly string[];
  timeoutMs?: number;
  storageKey?: string;
  /** Optional injection point for tests. Defaults to `globalThis.fetch`. */
  fetchFn?: typeof fetch;
  /** Optional injection point for tests. Defaults to `globalThis.sessionStorage`. */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
}

export class HiveRpcError extends Error {
  readonly code: number | undefined;
  readonly endpoint: string | undefined;

  constructor(message: string, options?: { code?: number; endpoint?: string; cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "HiveRpcError";
    this.code = options?.code;
    this.endpoint = options?.endpoint;
  }
}

export function sanitizeEndpoints(raw: readonly string[] | undefined): string[] {
  const source = raw && raw.length > 0 ? raw : DEFAULT_HIVE_RPC_ENDPOINTS;
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const item of source) {
    const trimmed = item.trim().replace(/\/+$/, "");
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        unique.push(trimmed);
      }
    } catch {
      // Skip malformed RPC endpoints from user config.
    }
  }

  return unique.length > 0 ? unique : [...DEFAULT_HIVE_RPC_ENDPOINTS];
}

function getDefaultStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
  try {
    return typeof globalThis.sessionStorage !== "undefined" ? globalThis.sessionStorage : null;
  } catch {
    return null;
  }
}

function isPostNotFoundError(err: JsonRpcErrorPayload): boolean {
  const msg = err.message.toLowerCase();
  if (
    msg.includes("does not exist") ||
    msg.includes("not found") ||
    msg.includes("unknown post")
  ) {
    return true;
  }
  // Hivemind bridge.get_discussion / bridge.get_post_header returns -32602 for missing posts.
  return err.code === -32602 && (msg.includes("invalid") || msg.includes("post"));
}

export class HiveRpcClient {
  private readonly endpoints: readonly string[];
  private readonly timeoutMs: number;
  private readonly storageKey: string;
  private readonly fetchFn: typeof fetch;
  private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  private nextRequestId = 1;

  constructor(options: HiveRpcClientOptions = {}) {
    this.endpoints = sanitizeEndpoints(options.endpoints);
    this.timeoutMs =
      options.timeoutMs !== undefined && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_TIMEOUT_MS;
    this.storageKey = options.storageKey ?? RPC_STORAGE_KEY;
    this.fetchFn = options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.storage = options.storage === undefined ? getDefaultStorage() : options.storage;
  }

  /**
   * Returns endpoints ordered with the cached healthy node first (if still in config).
   */
  getOrderedEndpoints(): string[] {
    const cached = this.readCachedEndpoint();
    if (!cached || !this.endpoints.includes(cached)) {
      return [...this.endpoints];
    }
    return [cached, ...this.endpoints.filter((ep) => ep !== cached)];
  }

  private readCachedEndpoint(): string | null {
    if (!this.storage) return null;
    try {
      return this.storage.getItem(this.storageKey);
    } catch {
      return null;
    }
  }

  private writeCachedEndpoint(endpoint: string): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.storageKey, endpoint);
    } catch {
      // Ignore QuotaExceededError / SecurityError in restricted environments.
    }
  }

  private clearCachedEndpoint(failedEndpoint: string): void {
    if (!this.storage) return;
    try {
      if (this.storage.getItem(this.storageKey) === failedEndpoint) {
        this.storage.removeItem(this.storageKey);
      }
    } catch {
      // Ignore storage failures.
    }
  }

  /**
   * Executes a JSON-RPC 2.0 call with AbortController timeout and automatic failover.
   */
  async call<T>(
    method: string,
    params: Record<string, unknown>,
    options?: {
      signal?: AbortSignal;
      treatNotFoundAsNull?: boolean;
    }
  ): Promise<{ result: T | null; endpoint: string }> {
    const ordered = this.getOrderedEndpoints();
    const requestId = this.nextRequestId++;
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: requestId,
      method,
      params,
    });

    const errors: string[] = [];

    for (const endpoint of ordered) {
      if (options?.signal?.aborted) {
        throw new HiveRpcError(`Request aborted before calling ${method}`, {
          cause: options.signal.reason,
        });
      }

      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => {
        controller.abort(new Error(`Timeout after ${String(this.timeoutMs)}ms`));
      }, this.timeoutMs);

      const onExternalAbort = (): void => {
        const reason: unknown = options?.signal?.reason;
        controller.abort(reason);
      };
      options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

      try {
        const response = await this.fetchFn(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body,
          signal: controller.signal,
          credentials: "omit",
          referrerPolicy: "no-referrer",
        });

        if (!response.ok) {
          throw new HiveRpcError(`HTTP ${String(response.status)} from ${endpoint}`, {
            endpoint,
          });
        }

        const payload = (await response.json()) as unknown;
        if (!payload || typeof payload !== "object") {
          throw new HiveRpcError(`Malformed JSON-RPC envelope from ${endpoint}`, { endpoint });
        }

        const typed = payload as JsonRpcResponse<T>;
        if (typed.error) {
          if (options?.treatNotFoundAsNull && isPostNotFoundError(typed.error)) {
            this.writeCachedEndpoint(endpoint);
            return { result: null, endpoint };
          }
          throw new HiveRpcError(
            `JSON-RPC ${method} error ${String(typed.error.code)}: ${typed.error.message}`,
            { code: typed.error.code, endpoint }
          );
        }

        this.writeCachedEndpoint(endpoint);
        return {
          result: typed.result === undefined ? null : typed.result,
          endpoint,
        };
      } catch (err) {
        if (options?.signal?.aborted) {
          const reason: unknown = options.signal.reason;
          throw new HiveRpcError(`Request aborted during ${method}`, {
            endpoint,
            cause: reason,
          });
        }

        this.clearCachedEndpoint(endpoint);
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${endpoint}: ${msg}`);
      } finally {
        clearTimeout(timeoutHandle);
        options?.signal?.removeEventListener("abort", onExternalAbort);
      }
    }

    throw new HiveRpcError(
      `All Hive RPC endpoints failed for ${method} (${errors.join("; ")})`
    );
  }

  /**
   * Loads an entire discussion tree via `bridge.get_discussion` in a single HTTPS POST.
   */
  async getDiscussion(
    author: string,
    permlink: string,
    options?: {
      observer?: string;
      signal?: AbortSignal;
    }
  ): Promise<DiscussionResult> {
    const cleanAuthor = author.trim().replace(/^@/, "").toLowerCase();
    const cleanPermlink = permlink.trim().toLowerCase();
    const observer = (options?.observer ?? cleanAuthor).trim().replace(/^@/, "").toLowerCase();

    const callOptions: { signal?: AbortSignal; treatNotFoundAsNull: boolean } = {
      treatNotFoundAsNull: true,
    };
    if (options?.signal) {
      callOptions.signal = options.signal;
    }

    const { result, endpoint } = await this.call<Record<string, HiveBridgePost>>(
      "bridge.get_discussion",
      {
        author: cleanAuthor,
        permlink: cleanPermlink,
        observer,
      },
      callOptions
    );

    if (!result || typeof result !== "object") {
      return {
        status: "uninitialized",
        endpoint,
        posts: {},
        approachingReplyCap: false,
      };
    }

    const keys = Object.keys(result);
    if (keys.length === 0) {
      return {
        status: "uninitialized",
        endpoint,
        posts: {},
        approachingReplyCap: false,
      };
    }

    const replyCount = Math.max(0, keys.length - 1);
    return {
      status: "ok",
      endpoint,
      posts: result,
      approachingReplyCap: replyCount >= HIVEMIND_REPLY_CAP_WARNING,
    };
  }

  /**
   * Lightweight existence & comment-count lookup via `bridge.get_post_header`.
   */
  async getPostHeader(
    author: string,
    permlink: string,
    signal?: AbortSignal
  ): Promise<{ header: HivePostHeader | null; endpoint: string }> {
    const cleanAuthor = author.trim().replace(/^@/, "").toLowerCase();
    const cleanPermlink = permlink.trim().toLowerCase();

    const callOptions: { signal?: AbortSignal; treatNotFoundAsNull: boolean } = {
      treatNotFoundAsNull: true,
    };
    if (signal) {
      callOptions.signal = signal;
    }

    const { result, endpoint } = await this.call<HivePostHeader>(
      "bridge.get_post_header",
      { author: cleanAuthor, permlink: cleanPermlink },
      callOptions
    );

    if (!result || !result.permlink) {
      return { header: null, endpoint };
    }

    return { header: result, endpoint };
  }

  /**
   * Fetches dynamic global properties needed to construct an unsigned Hive transaction header
   * for sign-only providers (such as local Fire Hive Key Signer `requestSignTx`).
   */
  async getDynamicGlobalProperties(signal?: AbortSignal): Promise<{
    head_block_number: number;
    head_block_id: string;
    time: string;
  }> {
    const { result } = await this.call<{
      head_block_number: number;
      head_block_id: string;
      time: string;
    }>("database_api.get_dynamic_global_properties", {}, signal ? { signal } : undefined);

    if (!result) {
      throw new HiveRpcError("Failed to fetch dynamic global properties.");
    }
    return result;
  }

  /**
   * Broadcasts an already-signed Hive transaction via `condenser_api.broadcast_transaction_synchronous`.
   */
  async broadcastSignedTransaction(
    signedTx: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{ id: string; block_num?: number }> {
    const { result } = await this.call<{ id?: string; block_num?: number }>(
      "condenser_api.broadcast_transaction_synchronous",
      // condenser_api expects positional params wrapped as array; JSON-RPC 2.0 allows object or array.
      [signedTx] as unknown as Record<string, unknown>,
      signal ? { signal } : undefined
    );

    return {
      id: result?.id ?? "",
      ...(result?.block_num !== undefined ? { block_num: result.block_num } : {}),
    };
  }
}
