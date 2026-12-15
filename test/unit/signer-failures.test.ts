import { describe, expect, it } from "vitest";
import { getRegisteredSigners } from "../../src/auth/providers";
import type { HivePostingOperation } from "../../src/auth/types";

interface CBResponse {
  success?: boolean;
  result?: unknown;
  message?: string;
  error?: unknown;
  data?: { id?: string; tx_id?: string; signature?: string };
}
type CB = (res: CBResponse) => void;

const SAMPLE_OP: HivePostingOperation = [
  "vote",
  { voter: "alice", author: "bob", permlink: "p1", weight: 10000 },
];

function must(id: string) {
  const adapter = getRegisteredSigners().find((p) => p.id === id);
  if (!adapter) throw new Error(`${id} adapter not found`);
  return adapter;
}


describe("wallet failure paths (T-1 / S-1 regression suite)", () => {
  it("rejects when the wallet reports success: false with a message", async () => {
    window.hive_keychain = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB,
        _rpc?: string | null
      ): void {
        cb?.({ success: false, message: "User canceled" });
      },
    };
    await expect(must("keychain").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /User canceled/
    );
  });

  it("rejects when the wallet reports an error without a success field (pins S-1)", async () => {
    window.hive_keychain = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB,
        _rpc?: string | null
      ): void {
        cb?.({ error: "user rejected" });
      },
    };
    await expect(must("keychain").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /user rejected/
    );
  });

  it("rejects when the wallet confirms success but returns no transaction id (pins S-1)", async () => {
    window.hive_keychain = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB,
        _rpc?: string | null
      ): void {
        cb?.({ success: true, result: {} });
      },
    };
    await expect(must("keychain").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /no transaction id/
    );
  });

  it("rejects when the wallet confirms success but returns an empty tx id (pins S-1)", async () => {
    window.hive_keychain = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB,
        _rpc?: string | null
      ): void {
        cb?.({ success: true, result: { id: "   " } });
      },
    };
    await expect(must("keychain").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /no transaction id/
    );
  });

  it("rejects when the provider method throws synchronously", async () => {
    window.hive_keychain = {
      requestBroadcast(): void {
        throw new Error("extension context invalidated");
      },
    };
    await expect(must("keychain").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /extension context invalidated/
    );
  });

  it("rejects when the provider promise rejects", async () => {
    window.hive_keychain = {
      async requestBroadcast(): Promise<unknown> {
        return Promise.reject(new Error("wallet pipe broken"));
      },
    };
    await expect(must("keychain").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /wallet pipe broken/
    );
  });

  it("rejects sign-in when the wallet reports failure without a signature", async () => {
    window.hive_keychain = {
      requestSignBuffer(
        _a: string,
        _m: string,
        _k: "Posting" | "posting",
        cb?: CB
      ): void {
        cb?.({ error: "user denied signing" });
      },
    };
    await expect(must("keychain").connect("alice")).rejects.toThrow(
      /user denied signing/
    );
  });

  it("resolves a bare-string broadcast ack with the string as tx id (documented contract)", async () => {
    window.hive_keychain = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB,
        _rpc?: string | null
      ): void {
        // Bare-string ack: the documented Keychain contract treats it as the
        // tx id itself (extractTxId returns result when it is a string).
        (cb as (res: string) => void)("tx-from-string-ack");
      },
    };
    const result = await must("keychain").broadcastPosting("alice", [SAMPLE_OP]);
    expect(result.txId).toBe("tx-from-string-ack");
    expect(result.provider).toBe("keychain");
  });
});

describe("Fire Hive Key Signer compat shim failure paths (S-1)", () => {
  it("rejects broadcast when the Fire shim omits success and only sets error", async () => {
    window.fireHiveSigner = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB,
        _rpc?: string | null
      ): void {
        cb?.({ error: "user rejected" });
      },
    };
    await expect(must("fire-hive").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /user rejected/
    );
  });

  it("rejects sign-in when the Fire shim returns a malformed 130-hex signature", async () => {
    window.fireHiveSigner = {
      requestSignBuffer(
        _a: string,
        _m: string,
        _k: "Posting" | "posting",
        cb?: CB
      ): void {
        cb?.({ success: true, result: "deadbeef" });
      },
    };
    await expect(must("fire-hive").connect("alice")).rejects.toThrow(
      /130 lowercase hex characters/
    );
  });

  it("rejects broadcast when the Fire shim confirms success without a tx id", async () => {
    window.fireHiveSigner = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB
      ): void {
        cb?.({ success: true, result: { tx_id: "  " } });
      },
    };
    await expect(must("fire-hive").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /no transaction id/
    );
  });
});

describe("S-2: remaining confirmation gaps", () => {
  it("rejects a primitive success callback (null)", async () => {
    window.hive_keychain = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB
      ): void {
        (cb as (r: unknown) => void)(null);
      },
    };
    await expect(must("keychain").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /invalid response/i
    );
  });

  it("rejects a primitive success callback (false)", async () => {
    window.hive_keychain = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB
      ): void {
        (cb as (r: unknown) => void)(false);
      },
    };
    await expect(must("keychain").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /invalid response/i
    );
  });

  it("rejects success:false with an empty message via the generic fallback", async () => {
    window.hive_keychain = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB
      ): void {
        cb?.({ success: false, message: "   " });
      },
    };
    await expect(must("keychain").broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /did not confirm/i
    );
  });

  it("Branch A fallback: signTx succeeds but RPC broadcast returns empty id -> S-2 rejection", async () => {
    // requestBroadcast refuses raw broadcast (Fire-style), fallback signs via the
    // wallet, then the site's own RPC broadcast must still satisfy the S-2
    // non-empty-id rule before the result can count as posted.
    window.fireHiveSigner = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB
      ): void {
        cb?.({ success: false, message: 'Fire Hive Login does not support "broadcast".' });
      },
      async requestSignTx(
        _a: string,
        tx: Record<string, unknown>
      ): Promise<{ success: boolean; result: Record<string, unknown> }> {
        return { success: true, result: { ...tx, signatures: ["x"] } };
      },
    };

    // rpc present but returns an empty id (node-side failure).
    const rpc = {
      getDynamicGlobalProperties: async () => ({
        head_block_number: 1,
        head_block_id: "0000000000000000000000000000000000000000",
        time: "2026-12-15T12:00:00",
      }),
      broadcastSignedTransaction: async () => ({ id: "" }),
    };
    const adapter = getRegisteredSigners(rpc as never).find((p) => p.id === "fire-hive");
    if (!adapter) throw new Error("fire-hive adapter not found");
    await expect(adapter.broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /broadcast returned no transaction id/
    );
  });

  it("Branch A fallback surfaces wallet signTx denial instead of failing silently", async () => {
    window.fireHiveSigner = {
      requestBroadcast(
        _a: string,
        _o: readonly unknown[],
        _k: "Posting" | "posting",
        cb?: CB
      ): void {
        cb?.({ success: false, message: 'Fire Hive Login does not support "broadcast".' });
      },
      requestSignTx(
        _a: string,
        _tx: Record<string, unknown>,
        _k: "Posting" | "posting",
        cb?: CB
      ): void {
        cb?.({ success: false, message: "user denied the operation (denied)" });
      },
    };

    const rpc = {
      getDynamicGlobalProperties: async () => ({
        head_block_number: 1,
        head_block_id: "0000000000000000000000000000000000000000",
        time: "2026-12-15T12:00:00",
      }),
      broadcastSignedTransaction: async () => ({ id: "never" }),
    };
    const adapter = getRegisteredSigners(rpc as never).find((p) => p.id === "fire-hive");
    if (!adapter) throw new Error("fire-hive adapter not found");
    await expect(adapter.broadcastPosting("alice", [SAMPLE_OP])).rejects.toThrow(
      /cancelled in your wallet|user denied/i
    );
  });
});
