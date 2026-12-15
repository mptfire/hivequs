import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getRegisteredSigners,
  loadSavedSession,
  registerCustomSigner,
  saveSession,
  type BrowserHiveProvider,
} from "../../src/auth/providers";
import type { HivePostingOperation } from "../../src/auth/types";
import { HiveRpcClient } from "../../src/rpc/client";

const VALID_SIG_130 = "a1b2c3d4e5".repeat(13);

const SAMPLE_REPLY_OP: HivePostingOperation = [
  "comment",
  {
    parent_author: "myblog",
    parent_permlink: "hq-demo-12345678",
    author: "alice",
    permlink: "re-myblog-test",
    title: "",
    body: "Hello Hive",
    json_metadata: "{}",
  },
];

function must<T>(value: T | undefined | null, name: string): T {
  if (value === undefined || value === null) {
    throw new Error(`${name} adapter not found`);
  }
  return value;
}

/**
 * Class-based signer whose methods read `this.tag` — throws immediately
 * if Hivequs ever invokes a wallet method detached from its provider receiver.
 */
class ClassFireHiveSigner implements BrowserHiveProvider {
  readonly tag: string = "fire-hive-instance";
  lastSignedMessage = "";
  lastBroadcastKeyType = "";

  async requestSignBuffer(
    _account: string,
    message: string,
    _keyType: "Posting" | "posting"
  ): Promise<{ success: boolean; result: string }> {
    if (!(this instanceof ClassFireHiveSigner) || this.tag !== "fire-hive-instance") {
      throw new TypeError("Detached `this` in requestSignBuffer");
    }
    this.lastSignedMessage = message;
    return { success: true, result: VALID_SIG_130.toUpperCase() };
  }

  async requestBroadcast(
    _account: string,
    _operations: readonly HivePostingOperation[],
    keyType: "Posting" | "posting"
  ): Promise<{ success: boolean; result: { id: string } }> {
    if (!(this instanceof ClassFireHiveSigner) || this.tag !== "fire-hive-instance") {
      throw new TypeError("Detached `this` in requestBroadcast");
    }
    this.lastBroadcastKeyType = keyType;
    return { success: true, result: { id: "tx-fire-001" } };
  }
}

class CallbackKeychainSigner implements BrowserHiveProvider {
  readonly marker: string = "keychain-cb";

  requestSignBuffer(
    _account: string,
    _message: string,
    _keyType: "Posting" | "posting",
    cb?: (res: { success: boolean; result: string }) => void
  ): void {
    if (!(this instanceof CallbackKeychainSigner) || this.marker !== "keychain-cb") {
      throw new TypeError("Detached `this` in keychain requestSignBuffer");
    }
    cb?.({ success: true, result: VALID_SIG_130 });
  }

  requestBroadcast(
    _account: string,
    _operations: readonly HivePostingOperation[],
    _keyType: "Posting" | "posting",
    cb?: (res: { success: boolean; result: { tx_id: string } }) => void
  ): void {
    if (!(this instanceof CallbackKeychainSigner) || this.marker !== "keychain-cb") {
      throw new TypeError("Detached `this` in keychain requestBroadcast");
    }
    cb?.({ success: true, result: { tx_id: "tx-kc-002" } });
  }
}

class SignOnlyFireHiveSigner implements BrowserHiveProvider {
  readonly tag: string = "sign-only";
  capturedUnsignedTx: Record<string, unknown> | null = null;

  async requestSignTx(
    _account: string,
    tx: Record<string, unknown>,
    _keyType: "Posting" | "posting"
  ): Promise<{ success: boolean; result: Record<string, unknown> }> {
    if (!(this instanceof SignOnlyFireHiveSigner) || this.tag !== "sign-only") {
      throw new TypeError("Detached `this` in requestSignTx");
    }
    this.capturedUnsignedTx = tx;
    return { success: true, result: { ...tx, signatures: [VALID_SIG_130] } };
  }
}

afterEach(() => {
  delete window.fireHiveSigner;
  delete window.fire_hive_signer;
  delete window.hive_keychain;
  delete window.peakvault;
  delete window.hive;
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("browser signer adapters (B1 receiver binding & Fire Hive Key Signer contract)", () => {
  it("preserves `this` binding on class-based Fire Hive Key Signer and normalizes 130-char hex signatures", async () => {
    const signer = new ClassFireHiveSigner();
    window.fireHiveSigner = signer;

    const adapter = must(
      getRegisteredSigners().find((p) => p.id === "fire-hive"),
      "fire-hive"
    );
    expect(adapter.isAvailable()).toBe(true);

    const session = await adapter.connect("@Alice");
    expect(session.username).toBe("alice");
    expect(session.provider).toBe("fire-hive");
    expect(session.signature).toBe(VALID_SIG_130);
    expect(signer.lastSignedMessage).toContain("hivequs-auth-v1\naccount:alice\n");

    const broadcast = await adapter.broadcastPosting("alice", [SAMPLE_REPLY_OP]);
    expect(broadcast).toEqual({ txId: "tx-fire-001", provider: "fire-hive" });
    expect(signer.lastBroadcastKeyType).toBe("Posting");
  });

  it("supports snake_case window.fire_hive_signer and callback-style Hive Keychain", async () => {
    window.fire_hive_signer = new ClassFireHiveSigner();
    window.hive_keychain = new CallbackKeychainSigner();

    const providers = getRegisteredSigners();
    const fire = must(providers.find((p) => p.id === "fire-hive"), "fire-hive");
    const kc = must(providers.find((p) => p.id === "keychain"), "keychain");

    expect(fire.isAvailable()).toBe(true);
    expect(kc.isAvailable()).toBe(true);

    const kcSession = await kc.connect("bob");
    expect(kcSession.signature).toBe(VALID_SIG_130);

    const kcTx = await kc.broadcastPosting("bob", [SAMPLE_REPLY_OP]);
    expect(kcTx).toEqual({ txId: "tx-kc-002", provider: "keychain" });
  });

  it("rejects malformed non-130-hex signatures from Fire Hive Key Signer", async () => {
    window.fireHiveSigner = {
      async requestSignBuffer() {
        return { success: true, result: "not-a-valid-130-char-hex-sig" };
      },
      async requestBroadcast() {
        return { success: true, result: { id: "unused" } };
      },
    };

    const adapter = must(
      getRegisteredSigners().find((p) => p.id === "fire-hive"),
      "fire-hive"
    );
    await expect(adapter.connect("alice")).rejects.toThrow(/130 lowercase hex characters/);
  });

  it("falls back to sign-only requestSignTx when the wallet refuses raw broadcast (Fire Hive Login shim)", async () => {
    // Replicates live staging QA: fire-hive-login claims window.hive_keychain,
    // requestBroadcast is rejected with its verbatim unsupported message, while
    // requestSignTx works (sign-only). The keychain adapter must recover.
    class FireShimViaKeychain implements BrowserHiveProvider {
      signCalls = 0;
      broadcastCalls = 0;
      requestBroadcast(
        _account: string,
        _operations: readonly HivePostingOperation[],
        _keyType: "Posting" | "posting",
        cb?: (res: { success: boolean; message?: string }) => void
      ): void {
        this.broadcastCalls += 1;
        cb?.({ success: false, message: 'Fire Hive Login does not support "broadcast".' });
      }
      async requestSignTx(
        _account: string,
        tx: Record<string, unknown>,
        _keyType: "Posting" | "posting"
      ): Promise<{ success: boolean; result: Record<string, unknown> }> {
        this.signCalls += 1;
        return { success: true, result: { ...tx, signatures: [VALID_SIG_130] } };
      }
    }
    const shim = new FireShimViaKeychain();
    window.hive_keychain = shim;

    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              head_block_number: 0x01234567,
              head_block_id: "0123456778563412000000000000000000000000",
              time: "2026-12-09T20:00:00",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            result: { id: "tx-fallback-004", block_num: 19088745 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );
    const rpc = new HiveRpcClient({ endpoints: ["https://mock.rpc"], storage: null, fetchFn });

    const adapter = must(getRegisteredSigners(rpc).find((p) => p.id === "keychain"), "keychain");
    const res = await adapter.broadcastPosting("alice", [SAMPLE_REPLY_OP]);
    expect(res).toEqual({ txId: "tx-fallback-004", provider: "keychain" });
    expect(shim.broadcastCalls).toBe(1);
    expect(shim.signCalls).toBe(1);
  });

  it("does NOT fall back when requestBroadcast fails for non-unsupported reasons (user denial)", async () => {
    class DenyingShim implements BrowserHiveProvider {
      signCalls = 0;
      async requestBroadcast(
        _account: string,
        _operations: readonly HivePostingOperation[],
        _keyType: "Posting" | "posting",
        cb?: (res: { success: boolean; message?: string }) => void
      ): Promise<void> {
        cb?.({ success: false, message: "user denied the operation" });
      }
      async requestSignTx(): Promise<{ success: boolean; result: Record<string, unknown> }> {
        this.signCalls += 1;
        return { success: true, result: {} };
      }
    }
    window.fireHiveSigner = new DenyingShim();

    const adapter = must(getRegisteredSigners().find((p) => p.id === "fire-hive"), "fire-hive");
    await expect(adapter.broadcastPosting("alice", [SAMPLE_REPLY_OP])).rejects.toThrow(
      /user denied the operation/
    );
    expect((window.fireHiveSigner as unknown as { signCalls: number }).signCalls).toBe(0);
  });

  it("terminal error stays accurate when a broadcast-refusing wallet has no sign-only path (no rpc)", async () => {
    class BroadcastRefuser implements BrowserHiveProvider {
      async requestBroadcast(
        _account: string,
        _operations: readonly HivePostingOperation[],
        _keyType: "Posting" | "posting",
        cb?: (res: { success: boolean; message?: string }) => void
      ): Promise<void> {
        cb?.({ success: false, message: 'Wallet does not support "broadcast".' });
      }
    }
    window.fireHiveSigner = new BroadcastRefuser();

    // No rpc passed to getRegisteredSigners -> fallback cannot broadcast.
    const adapter = must(getRegisteredSigners().find((p) => p.id === "fire-hive"), "fire-hive");
    await expect(adapter.broadcastPosting("alice", [SAMPLE_REPLY_OP])).rejects.toThrow(
      /does not support Posting transaction broadcasts/
    );
  });

  it("builds TaPoS header and broadcasts via RPC for sign-only requestSignTx providers", async () => {
    const signOnly = new SignOnlyFireHiveSigner();
    window.fireHiveSigner = signOnly;

    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              head_block_number: 0x01234567,
              // Bytes 4..7 = 0x78, 0x56, 0x34, 0x12 => little-endian 0x12345678
              head_block_id: "0123456778563412000000000000000000000000",
              time: "2026-12-09T20:00:00",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            result: { id: "tx-signed-rpc-003", block_num: 19088744 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );

    const rpc = new HiveRpcClient({
      endpoints: ["https://mock.rpc"],
      storage: null,
      fetchFn,
    });

    const adapter = must(
      getRegisteredSigners(rpc).find((p) => p.id === "fire-hive"),
      "fire-hive"
    );
    expect(adapter.isAvailable()).toBe(true);

    const res = await adapter.broadcastPosting("alice", [SAMPLE_REPLY_OP]);
    expect(res).toEqual({ txId: "tx-signed-rpc-003", provider: "fire-hive" });
    expect(signOnly.capturedUnsignedTx?.ref_block_num).toBe(0x4567);
    expect(signOnly.capturedUnsignedTx?.ref_block_prefix).toBe(0x12345678);
    expect(signOnly.capturedUnsignedTx?.expiration).toBe("2026-12-09T20:01:00");
  });

  it("allows programmatic override via registerCustomSigner", () => {
    registerCustomSigner({
      id: "uwp",
      label: "Custom UWP Bridge",
      isAvailable: () => true,
      connect: async (username) => ({
        username,
        provider: "uwp",
        expiresAt: Date.now() + 60_000,
      }),
      broadcastPosting: async () => ({ txId: "tx-custom", provider: "uwp" }),
    });

    const custom = must(getRegisteredSigners().find((p) => p.id === "uwp"), "uwp");
    expect(custom.label).toBe("Custom UWP Bridge");
    expect(custom.isAvailable()).toBe(true);
  });
});

describe("sessionStorage privacy and expiry (H3)", () => {
  it("strips signature before writing sessionStorage and evicts expired sessions", () => {
    saveSession({
      username: "alice",
      provider: "fire-hive",
      signature: VALID_SIG_130,
      expiresAt: Date.now() + 60_000,
    });

    const raw = sessionStorage.getItem("hivequs:session") ?? "";
    expect(raw).not.toContain(VALID_SIG_130);

    const loaded = loadSavedSession();
    expect(loaded?.username).toBe("alice");
    expect(loaded?.signature).toBeUndefined();

    saveSession({
      username: "alice",
      provider: "fire-hive",
      expiresAt: Date.now() - 1_000,
    });
    expect(loadSavedSession()).toBeNull();
    expect(sessionStorage.getItem("hivequs:session")).toBeNull();
  });
});
