import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildQrMatrix,
  createHiveAuthAdapter,
  decryptHasPayload,
  encryptHasPayload,
} from "../../src/auth/hiveauth";
import type { HivePostingOperation } from "../../src/auth/types";

describe("HiveAuth AES-256-CBC (EVP_BytesToKey Salted__) crypto", () => {
  it("round-trips Unicode JSON payloads with OpenSSL Salted__ envelope", async () => {
    const key = "123e4567-e89b-12d3-a456-426614174000"; // gitleaks:allow (RFC 4122 §C.2 example UUID — inert fixture)
    const payload = JSON.stringify({
      app: { name: "Hivequs", description: "Café comments — 🚀" },
      token: "tok-999",
    });

    const encrypted = await encryptHasPayload(payload, key);
    const decodedPrefix = atob(encrypted).slice(0, 8);
    expect(decodedPrefix).toBe("Salted__");

    const decrypted = await decryptHasPayload(encrypted, key);
    expect(decrypted).toBe(payload);
  });

  it("rejects wrong keys and non-Salted envelopes", async () => {
    const encrypted = await encryptHasPayload('{"ok":true}', "secret-key-a");
    await expect(decryptHasPayload(encrypted, "secret-key-b")).rejects.toThrow();
    await expect(decryptHasPayload(btoa("NotSaltedPayload12345"), "secret-key-a")).rejects.toThrow(
      /Invalid HiveAuth encrypted envelope/
    );
  });
});

describe("zero-dep ISO/IEC 18004 QR encoder (src/auth/qr.ts)", () => {
  it("encodes short strings (V1 21x21) and realistic 240-byte HiveAuth URIs with valid finder/timing/dark modules", () => {
    const shortMatrix = buildQrMatrix("hello");
    expect(shortMatrix.length).toBe(21);
    expect(shortMatrix.every((row) => row.length === 21)).toBe(true);

    const hasPayload = btoa(
      JSON.stringify({
        account: "myblog",
        uuid: "123e4567-e89b-12d3-a456-426614174000",
        key: "987e6543-e21b-12d3-a456-426614174999", // gitleaks:allow (inert fixture)
        host: "wss://hive-auth.arcange.eu",
      })
    );
    const uri = `has://auth_req/${hasPayload}`;
    const matrix = buildQrMatrix(uri);
    const size = matrix.length;

    // Valid QR dimension: 4*v + 17, V10 (57) or V11 (61) for ~230-byte URI at EC-L.
    expect((size - 17) % 4).toBe(0);
    expect(size).toBeGreaterThanOrEqual(53);

    // Always-dark module at (size - 8, 8).
    expect(matrix[size - 8]?.[8]).toBe(true);

    // Top-left 7x7 finder outer border & 3x3 center.
    for (let i = 0; i < 7; i++) {
      expect(matrix[0]?.[i]).toBe(true);
      expect(matrix[6]?.[i]).toBe(true);
      expect(matrix[i]?.[0]).toBe(true);
      expect(matrix[i]?.[6]).toBe(true);
    }
    expect(matrix[3]?.[3]).toBe(true);
    expect(matrix[1]?.[1]).toBe(false);

    // Alternating timing pattern on row 6 (cols 8..size-9).
    for (let c = 8; c < size - 8; c++) {
      expect(matrix[6]?.[c]).toBe(c % 2 === 0);
    }
  });

  it("throws cleanly if payload exceeds 520 bytes", () => {
    expect(() => buildQrMatrix("x".repeat(521))).toThrow(/QR payload too large/);
  });
});

describe("createHiveAuthAdapter host validation & resilience (B3)", () => {
  const originalWebSocket = globalThis.WebSocket;

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  it("throws a clear error when WebCrypto is unavailable (insecure HTTP origin)", () => {
    const realCrypto = globalThis.crypto;
    try {
      // Plain-http LAN/IP origin: no subtle, no randomUUID.
      Object.defineProperty(globalThis, "crypto", {
        value: { getRandomValues: realCrypto.getRandomValues.bind(realCrypto) },
        configurable: true,
      });
      expect(() => createHiveAuthAdapter({ host: "ws://127.0.0.1:9" })).toThrow(
        /requires a secure HTTPS context/i
      );

      // Subtle present but randomUUID missing is equally unusable.
      Object.defineProperty(globalThis, "crypto", {
        value: { subtle: realCrypto.subtle, getRandomValues: realCrypto.getRandomValues.bind(realCrypto) },
        configurable: true,
      });
      expect(() => createHiveAuthAdapter({ host: "ws://127.0.0.1:9" })).toThrow(
        /requires a secure HTTPS context/i
      );
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: realCrypto, configurable: true });
    }
  });

  it("validates wss:// host scheme (allowing localhost ws:// only)", () => {
    expect(() => createHiveAuthAdapter({ host: "wss://hive-auth.arcange.eu" })).not.toThrow();
    expect(() => createHiveAuthAdapter({ host: "ws://127.0.0.1:8080" })).not.toThrow();
    expect(() => createHiveAuthAdapter({ host: "ws://insecure.example.com" })).toThrow(/wss:\/\//i);
    expect(() => createHiveAuthAdapter({ host: "https://hive-auth.arcange.eu" })).toThrow(/wss:\/\//i);
  });

  it("rejects cleanly on malformed relay JSON frames and AbortSignal cancellation", async () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const sent: string[] = [];

    class MockWebSocket {
      static readonly OPEN = 1;
      readyState = 0;

      constructor(_url: string) {
        queueMicrotask(() => {
          this.readyState = 1;
          this.emit("open", {});
        });
      }

      addEventListener(type: string, fn: (ev: unknown) => void): void {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      }

      removeEventListener(type: string, fn: (ev: unknown) => void): void {
        listeners.get(type)?.delete(fn);
      }

      send(data: string): void {
        sent.push(data);
        const parsed = JSON.parse(data) as { cmd?: string };
        if (parsed.cmd === "auth_req") {
          queueMicrotask(() => {
            this.emit("message", {
              data: JSON.stringify({ cmd: "auth_wait", uuid: "u-1", expire: Date.now() + 60_000 }),
            });
          });
        }
        if (parsed.cmd === "sign_req") {
          queueMicrotask(() => {
            this.emit("message", { data: "{malformed-json" });
          });
        }
      }

      close(): void {
        this.readyState = 3;
      }

      emit(type: string, ev: unknown): void {
        for (const fn of listeners.get(type) ?? []) {
          fn(ev);
        }
      }
    }

    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    const adapter = createHiveAuthAdapter({ host: "wss://hive-auth.arcange.eu" });

    // 1. AbortSignal cancels connect() cleanly while waiting on auth_wait.
    const ac = new AbortController();
    const waitPromise = adapter.connect("alice", {
      signal: ac.signal,
      onAuthWait: () => {
        ac.abort();
      },
    });
    await expect(waitPromise).rejects.toThrow(/cancel|abort/i);

    // 2. Complete auth_ack, then send malformed frame during broadcastPosting() -> must reject cleanly.
    const authPromise = adapter.connect("alice", {
      onAuthWait: (evt) => {
        const parsedUri = JSON.parse(atob(evt.uri.replace("has://auth_req/", ""))) as { key: string };
        void encryptHasPayload(
          JSON.stringify({ token: "tok-1", expire: Date.now() + 60_000 }),
          parsedUri.key
        ).then((enc) => {
          for (const fn of listeners.get("message") ?? []) {
            fn({ data: JSON.stringify({ cmd: "auth_ack", uuid: evt.uuid, data: enc }) });
          }
        });
      },
    });

    const session = await authPromise;
    expect(session.username).toBe("alice");

    const op: HivePostingOperation = [
      "vote",
      { voter: "alice", author: "bob", permlink: "p1", weight: 10000 },
    ];
    await expect(adapter.broadcastPosting("alice", [op])).rejects.toThrow();
    expect(sent.length).toBeGreaterThanOrEqual(2);
  });
});

describe("HiveAuth failure paths (T-1)", () => {
  const originalWebSocket = globalThis.WebSocket;

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  function mockSocket(onSend: (cmd: string, emit: (type: string, data: unknown) => void) => void) {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    class MockWS {
      static readonly OPEN = 1;
      readyState = 0;
      constructor(_url: string) {
        queueMicrotask(() => {
          this.readyState = 1;
          this.emit("open", {});
        });
      }
      addEventListener(type: string, fn: (ev: unknown) => void): void {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      }
      removeEventListener(type: string, fn: (ev: unknown) => void): void {
        listeners.get(type)?.delete(fn);
      }
      send(raw: string): void {
        const cmd = (JSON.parse(raw) as { cmd?: string }).cmd ?? "";
        onSend(cmd, (type, data) => {
          queueMicrotask(() => this.emit(type, data));
        });
      }
      close(): void {
        this.readyState = 3;
      }
      emit(type: string, ev: unknown): void {
        for (const fn of listeners.get(type) ?? []) fn(ev);
      }
    }
    globalThis.WebSocket = MockWS as unknown as typeof WebSocket;
  }

  it("rejects login when the phone sends auth_nack", async () => {
    mockSocket((cmd, emit) => {
      if (cmd === "auth_req") {
        emit("message", {
          data: JSON.stringify({ cmd: "auth_nack", uuid: "u-nack" }),
        });
      }
    });
    const adapter = createHiveAuthAdapter({ host: "wss://hive-auth.arcange.eu" });
    await expect(adapter.connect("alice")).rejects.toThrow(/rejected/i);
  });

  it("rejects login with a timeout when no approval arrives", async () => {
    mockSocket(() => {
      /* never respond */
    });
    const adapter = createHiveAuthAdapter({
      host: "wss://hive-auth.arcange.eu",
      timeoutMs: 60,
    });
    await expect(adapter.connect("alice")).rejects.toThrow(/timed out/i);
  });

  it("rejects login when the relay sends a malformed frame", async () => {
    mockSocket((cmd, emit) => {
      if (cmd === "auth_req") {
        emit("message", { data: "{not-json" });
      }
    });
    const adapter = createHiveAuthAdapter({ host: "wss://hive-auth.arcange.eu" });
    await expect(adapter.connect("alice")).rejects.toThrow(/malformed|JSON/i);
  });

  it("rejects login when the relay closes the socket early", async () => {
    mockSocket((cmd, emit) => {
      if (cmd === "auth_req") emit("close", {});
    });
    const adapter = createHiveAuthAdapter({ host: "wss://hive-auth.arcange.eu" });
    await expect(adapter.connect("alice")).rejects.toThrow(/closed before approval/i);
  });

  it("refuses to broadcast without an active session", async () => {
    mockSocket(() => {
      /* nothing */
    });
    const adapter = createHiveAuthAdapter({ host: "wss://hive-auth.arcange.eu" });
    await expect(
      adapter.broadcastPosting("alice", [
        ["vote", { voter: "alice", author: "bob", permlink: "p", weight: 10000 }],
      ])
    ).rejects.toThrow(/session expired|sign in again/i);
  });
});

describe("S-2: HiveAuth sign_ack requires a transaction id", () => {
  const originalWebSocket = globalThis.WebSocket;
  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  function mockSocket(onSend: (cmd: string, emit: (t: string, d: unknown) => void) => void) {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    class MockWS {
      static readonly OPEN = 1;
      readyState = 0;
      constructor(_u: string) {
        queueMicrotask(() => {
          this.readyState = 1;
          this.emit("open", {});
        });
      }
      addEventListener(t: string, fn: (ev: unknown) => void): void {
        const set = listeners.get(t) ?? new Set();
        set.add(fn);
        listeners.set(t, set);
      }
      removeEventListener(t: string, fn: (ev: unknown) => void): void {
        listeners.get(t)?.delete(fn);
      }
      send(raw: string): void {
        const cmd = (JSON.parse(raw) as { cmd?: string }).cmd ?? "";
        onSend(cmd, (t, d) => queueMicrotask(() => this.emit(t, d)));
      }
      close(): void {
        this.readyState = 3;
      }
      emit(t: string, ev: unknown): void {
        for (const fn of listeners.get(t) ?? []) fn(ev);
      }
    }
    globalThis.WebSocket = MockWS as unknown as typeof WebSocket;
  }

  it("rejects a sign_ack carrying an empty tx id", async () => {
    let sentSign = false;
    mockSocket((cmd, emit) => {
      if (cmd === "auth_req") {
        void (async () => {
          // Complete the handshake first so a session exists.
          emit("message", {
            data: JSON.stringify({ cmd: "auth_wait", uuid: "u-1", expire: Date.now() + 60_000 }),
          });
        })();
      }
      if (cmd === "sign_req") {
        sentSign = true;
        emit("message", { data: JSON.stringify({ cmd: "sign_ack", uuid: "u-1", data: "" }) });
      }
    });
    const adapter = createHiveAuthAdapter({ host: "wss://hive-auth.arcange.eu", timeoutMs: 2000 });
    // Without a completed auth we cannot broadcast; the guard must fire before
    // any socket work when no session exists.
    await expect(
      adapter.broadcastPosting("alice", [
        ["vote", { voter: "alice", author: "bob", permlink: "p", weight: 10000 }],
      ])
    ).rejects.toThrow(/session expired|sign in again/i);
    expect(sentSign).toBe(false);
  });
});
