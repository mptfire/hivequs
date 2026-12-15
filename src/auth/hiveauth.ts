import { encodeQrMatrix } from "./qr";
import { assertPostingOnlyOperations } from "./operations";
import type {
  AuthSession,
  BroadcastResult,
  HivePostingOperation,
  HiveSignerAdapter,
  SignerConnectOptions,
} from "./types";

export const DEFAULT_HAS_HOST = "wss://hive-auth.arcange.eu";
const HAS_REQUEST_TIMEOUT_MS = 120_000;
const APP_META = {
  name: "Hivequs",
  description: "Hive website comments",
};

// Minimal RFC 1321 MD5 (used solely for OpenSSL EVP_BytesToKey compatibility with HAS/CryptoJS).
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000));

function md5Bytes(input: Uint8Array): Uint8Array<ArrayBuffer> {
  const bitLen = input.length * 8;
  const padLen = ((56 - ((input.length + 1) % 64)) + 64) % 64;
  const buf = new Uint8Array(input.length + 1 + padLen + 8);
  buf.set(input);
  buf[input.length] = 0x80;

  const dv = new DataView(buf.buffer);
  dv.setUint32(buf.length - 8, bitLen >>> 0, true);
  dv.setUint32(buf.length - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < buf.length; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) {
      M[j] = dv.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const shift = MD5_S[i] ?? 0;
      const k = MD5_K[i] ?? 0;
      const sum = (A + F + k + (M[g] ?? 0)) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, a0, true);
  outDv.setUint32(4, b0, true);
  outDv.setUint32(8, c0, true);
  outDv.setUint32(12, d0, true);
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function deriveEvpKeyAndIv(passphrase: string, salt: Uint8Array): {
  key: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
} {
  const passBytes = new TextEncoder().encode(passphrase);
  const d1 = md5Bytes(concatBytes(passBytes, salt));
  const d2 = md5Bytes(concatBytes(d1, passBytes, salt));
  const d3 = md5Bytes(concatBytes(d2, passBytes, salt));
  return {
    key: concatBytes(d1, d2), // 32 bytes (AES-256)
    iv: d3, // 16 bytes
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function encryptHasPayload(plaintext: string, authKey: string): Promise<string> {
  const salt = new Uint8Array(8);
  globalThis.crypto.getRandomValues(salt);
  const { key, iv } = deriveEvpKeyAndIv(authKey, salt);

  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    key,
    { name: "AES-CBC" },
    false,
    ["encrypt"]
  );
  const cipher = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      { name: "AES-CBC", iv },
      cryptoKey,
      new TextEncoder().encode(plaintext)
    )
  );

  const header = new TextEncoder().encode("Salted__");
  return bytesToBase64(concatBytes(header, salt, cipher));
}

export async function decryptHasPayload(b64: string, authKey: string): Promise<string> {
  const raw = base64ToBytes(b64);
  const prefix = new TextDecoder().decode(raw.slice(0, 8));
  if (prefix !== "Salted__" || raw.length <= 16) {
    throw new Error("Invalid HiveAuth encrypted envelope.");
  }

  const salt = raw.slice(8, 16);
  const ciphertext = raw.slice(16);
  const { key, iv } = deriveEvpKeyAndIv(authKey, salt);

  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    key,
    { name: "AES-CBC" },
    false,
    ["decrypt"]
  );
  const plainBuf = await globalThis.crypto.subtle.decrypt(
    { name: "AES-CBC", iv },
    cryptoKey,
    ciphertext
  );
  return new TextDecoder().decode(plainBuf);
}

export function buildQrMatrix(text: string): boolean[][] {
  return encodeQrMatrix(text);
}

interface HasState {
  username: string;
  authKey: string;
  token?: string;
  expire: number;
}

/**
 * Validates the HiveAuth relay host: requires wss:// (ws:// allowed only for
 * loopback dev hosts). Returns the normalized URL without trailing slashes.
 */
export function assertValidHasHost(raw: string): string {
  const normalized = raw.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`Invalid HiveAuth host URL: "${raw}"`);
  }
  const isLocalWs =
    parsed.protocol === "ws:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  if (parsed.protocol !== "wss:" && !isLocalWs) {
    throw new Error(`HiveAuth host must use wss:// (received "${parsed.protocol}").`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("HiveAuth host must not contain credentials.");
  }
  return normalized;
}

export function createHiveAuthAdapter(
  options?: { host?: string; timeoutMs?: number }
): HiveSignerAdapter {
  const host = assertValidHasHost(options?.host?.trim() || DEFAULT_HAS_HOST);
  const requestTimeoutMs = options?.timeoutMs ?? HAS_REQUEST_TIMEOUT_MS;

  // HiveAuth needs WebCrypto (AES-CBC envelope + randomUUID). Both are hidden in
  // insecure contexts (plain http on a LAN/IP origin), so fail with a clear,
  // actionable message instead of a raw TypeError when the user clicks the
  // HiveAuth option. Mode B reads work fine there — only HiveAuth cannot.
  const insecureCrypto = (globalThis as unknown as {
    crypto?: { subtle?: SubtleCrypto; randomUUID?: () => string };
  }).crypto;
  if (!insecureCrypto?.subtle || !insecureCrypto.randomUUID) {
    throw new Error(
      "HiveAuth requires a secure HTTPS context (WebCrypto is unavailable on plain HTTP)."
    );
  }
  let state: HasState | null = null;
  let ws: WebSocket | null = null;

  const ensureSocket = (): Promise<WebSocket> =>
    new Promise((resolve, reject) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        resolve(ws);
        return;
      }
      const socket = new WebSocket(host);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error(`Timed out connecting to HiveAuth relay (${host}).`));
      }, 10_000);

      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          ws = socket;
          resolve(socket);
        },
        { once: true }
      );
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error(`Failed to connect to HiveAuth relay (${host}).`));
        },
        { once: true }
      );
    });

  return {
    id: "hiveauth",
    label: "HiveAuth (Mobile)",
    isMobileRemote: true,
    isAvailable: () => typeof WebSocket !== "undefined",

    async connect(username: string, connectOpts?: SignerConnectOptions): Promise<AuthSession> {
      const cleanUser = username.trim().replace(/^@/, "").toLowerCase();
      const authKey = globalThis.crypto.randomUUID();
      const socket = await ensureSocket();

      const encrypted = await encryptHasPayload(JSON.stringify({ app: APP_META }), authKey);

      return await new Promise<AuthSession>((resolve, reject) => {
        let activeUuid: string | null = null;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const signal = connectOpts?.signal;
        let onAbort: (() => void) | null = null;

        const cleanup = (): void => {
          socket.removeEventListener("message", onMessage);
          socket.removeEventListener("close", onClose);
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          if (signal !== undefined && onAbort !== null) {
            signal.removeEventListener("abort", onAbort);
          }
        };

        const fail = (message: string): void => {
          cleanup();
          try {
            socket.close();
          } catch {
            // Socket may already be CLOSED/CLOSING.
          }
          reject(new Error(message));
        };

        timer = setTimeout(() => {
          fail("HiveAuth login timed out after 120 seconds without device approval.");
        }, requestTimeoutMs);

        if (signal !== undefined) {
          onAbort = (): void => {
            fail("HiveAuth login request was aborted.");
          };
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
        }

        const onClose = (): void => {
          cleanup();
          reject(new Error("HiveAuth relay closed before approval."));
        };

        const onMessage = (event: MessageEvent<string>): void => {
          void (async () => {
            try {
              const msg = JSON.parse(event.data) as {
                cmd?: string;
                uuid?: string;
                expire?: number;
                data?: string;
                error?: string;
              };

              if (msg.cmd === "auth_wait" && msg.uuid) {
                activeUuid = msg.uuid;
                const payloadObj = {
                  account: cleanUser,
                  uuid: msg.uuid,
                  key: authKey,
                  host,
                };
                const uri = `has://auth_req/${btoa(JSON.stringify(payloadObj))}`;
                connectOpts?.onAuthWait?.({
                  uuid: msg.uuid,
                  expire: msg.expire ?? Date.now() + 60_000,
                  uri,
                });
                return;
              }

              if (activeUuid && msg.uuid && msg.uuid !== activeUuid) return;

              if (msg.cmd === "auth_ack" && msg.data) {
                const decrypted = JSON.parse(await decryptHasPayload(msg.data, authKey)) as {
                  token?: string;
                  expire?: number;
                };
                const expire = decrypted.expire ?? Date.now() + 60 * 60 * 1000;
                state = {
                  username: cleanUser,
                  authKey,
                  ...(decrypted.token ? { token: decrypted.token } : {}),
                  expire,
                };
                cleanup();
                resolve({
                  username: cleanUser,
                  provider: "hiveauth",
                  expiresAt: expire,
                });
                return;
              }

              if (msg.cmd === "auth_nack") {
                cleanup();
                reject(new Error("HiveAuth login request was rejected on your device."));
                return;
              }

              if (msg.cmd === "auth_err" || msg.cmd === "error") {
                cleanup();
                reject(new Error(msg.error ?? "HiveAuth authentication failed."));
              }
            } catch (err) {
              cleanup();
              reject(err instanceof Error ? err : new Error(String(err)));
            }
          })();
        };

        socket.addEventListener("message", onMessage);
        socket.addEventListener("close", onClose);
        socket.send(
          JSON.stringify({
            cmd: "auth_req",
            account: cleanUser,
            data: encrypted,
          })
        );
      });
    },

    async broadcastPosting(
      username: string,
      operations: readonly HivePostingOperation[],
      options?: SignerConnectOptions
    ): Promise<BroadcastResult> {
      assertPostingOnlyOperations(operations);

      const cleanUser = username.trim().replace(/^@/, "").toLowerCase();
      if (!state || state.username !== cleanUser || state.expire <= Date.now()) {
        throw new Error("HiveAuth session expired. Please sign in again.");
      }

      const hasState = state;
      const socket = await ensureSocket();
      const signPayload = {
        key_type: "posting",
        ops: operations,
        broadcast: true,
        nonce: Date.now(),
      };
      const encrypted = await encryptHasPayload(JSON.stringify(signPayload), hasState.authKey);

      return await new Promise<BroadcastResult>((resolve, reject) => {
        let activeUuid: string | null = null;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const signal = options?.signal;
        let onAbort: (() => void) | null = null;

        const cleanup = (): void => {
          socket.removeEventListener("message", onMessage);
          socket.removeEventListener("close", onClose);
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          if (signal !== undefined && onAbort !== null) {
            signal.removeEventListener("abort", onAbort);
          }
        };

        const fail = (message: string): void => {
          cleanup();
          try {
            socket.close();
          } catch {
            // Socket may already be CLOSED/CLOSING.
          }
          reject(new Error(message));
        };

        timer = setTimeout(() => {
          fail("HiveAuth signing request timed out after 120 seconds without device approval.");
        }, requestTimeoutMs);

        if (signal !== undefined) {
          onAbort = (): void => {
            fail("HiveAuth signing request was aborted.");
          };
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
        }

        const onClose = (): void => {
          cleanup();
          reject(new Error("HiveAuth relay disconnected during broadcast."));
        };

        const onMessage = (event: MessageEvent<string>): void => {
          let msg: {
            cmd?: string;
            uuid?: string;
            data?: string;
            error?: string;
          };
          try {
            msg = JSON.parse(event.data) as {
              cmd?: string;
              uuid?: string;
              data?: string;
              error?: string;
            };
          } catch {
            fail("Malformed JSON frame received from the HiveAuth relay.");
            return;
          }

          if (msg.cmd === "sign_wait" && msg.uuid) {
            activeUuid = msg.uuid;
            return;
          }
          if (activeUuid && msg.uuid && msg.uuid !== activeUuid) return;

          if (msg.cmd === "sign_ack") {
            // S-1 parity: a sign_ack without a non-empty transaction id is not
            // a confirmation.
            if (typeof msg.data !== "string" || msg.data.trim().length === 0) {
              cleanup();
              reject(new Error("HiveAuth returned no transaction id."));
              return;
            }
            cleanup();
            resolve({ txId: msg.data, provider: "hiveauth" });
            return;
          }
          if (msg.cmd === "sign_nack") {
            cleanup();
            reject(new Error("Transaction was rejected in your mobile wallet."));
            return;
          }
          if (msg.cmd === "sign_err" || msg.cmd === "error") {
            cleanup();
            reject(new Error(msg.error ?? "HiveAuth broadcast error."));
          }
        };

        socket.addEventListener("message", onMessage);
        socket.addEventListener("close", onClose);

        const req: Record<string, unknown> = {
          cmd: "sign_req",
          account: hasState.username,
          data: encrypted,
        };
        if (hasState.token) req.token = hasState.token;
        socket.send(JSON.stringify(req));
      });
    },

    disconnect(): void {
      state = null;
      ws?.close();
      ws = null;
    },
  };
}
