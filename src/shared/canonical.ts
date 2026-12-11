export interface CanonicalizeOptions {
  /** Preserve http:// scheme (for local dev/testing only). Defaults to false (normalizes to https://). */
  allowHttp?: boolean;
}

const VALID_PREFIX_RE = /^[a-z][a-z0-9-]{0,15}$/;
const MAX_SLUG_LENGTH = 40;

/**
 * Normalizes a blog post URL so query params, fragments, casing, default ports,
 * and trailing slashes never spawn duplicate Hive threads.
 */
export function canonicalizeUrl(rawUrl: string, options: CanonicalizeOptions = {}): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid canonical URL: "${rawUrl}"`);
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}" in "${rawUrl}"`);
  }

  const protocol = options.allowHttp ? parsed.protocol : "https:";
  const hostname = parsed.hostname.toLowerCase();

  let port = parsed.port;
  if ((protocol === "https:" && port === "443") || (protocol === "http:" && port === "80")) {
    port = "";
  }
  const host = port ? `${hostname}:${port}` : hostname;

  // Collapse duplicate slashes and strip trailing slash unless path is root "/".
  let pathname = parsed.pathname.replace(/\/{2,}/g, "/");
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }
  if (!pathname.startsWith("/")) {
    pathname = `/${pathname}`;
  }

  return `${protocol}//${host}${pathname}`;
}

/**
 * Converts a normalized URL pathname into a Hive-safe slug ([a-z0-9-], max 40 chars).
 */
export function slugifyPathname(pathname: string): string {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Keep raw pathname if percent-encoding is malformed.
  }

  const normalized = decoded
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");

  return normalized.length > 0 ? normalized : "root";
}

/**
 * Minimal SHA-256 (FIPS 180-4) returning the first 8 hex chars of the ASCII
 * hex digest input. Used only as a fallback when `crypto.subtle` is
 * unavailable — i.e. an insecure context (plain http on a LAN/IP host, or a
 * browser that restricts SubtleCrypto). Byte-identical to the WebCrypto path:
 * the digest is the same, so permlinks match across contexts.
 */
export function sha256HexFallback(input: string): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const msg = new TextEncoder().encode(input);
  const bitLen = msg.length * 8;
  const padded = new Uint8Array(((msg.length + 9 + 63) >> 6) << 6);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000) >>> 0);
  dv.setUint32(padded.length - 4, bitLen >>> 0);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15] ?? 0, 7) ^ rotr(w[i - 15] ?? 0, 18) ^ ((w[i - 15] ?? 0) >>> 3);
      const s1 = rotr(w[i - 2] ?? 0, 17) ^ rotr(w[i - 2] ?? 0, 19) ^ ((w[i - 2] ?? 0) >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = [H[0] ?? 0, H[1] ?? 0, H[2] ?? 0, H[3] ?? 0, H[4] ?? 0, H[5] ?? 0, H[6] ?? 0, H[7] ?? 0];

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + (K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }

    H[0] = ((H[0] ?? 0) + a) >>> 0;
    H[1] = ((H[1] ?? 0) + b) >>> 0;
    H[2] = ((H[2] ?? 0) + c) >>> 0;
    H[3] = ((H[3] ?? 0) + d) >>> 0;
    H[4] = ((H[4] ?? 0) + e) >>> 0;
    H[5] = ((H[5] ?? 0) + f) >>> 0;
    H[6] = ((H[6] ?? 0) + g) >>> 0;
    H[7] = ((H[7] ?? 0) + h) >>> 0;
  }

  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += (H[i] ?? 0).toString(16).padStart(8, "0");
  }
  return hex;
}

/**
 * Full lowercase hex SHA-256 of the UTF-8 encoding of `input`.
 * Uses WebCrypto when available, otherwise the in-bundle FIPS 180-4 fallback —
 * both produce identical digests (asserted against the FIPS 180-4 vectors and
 * byte-for-byte against crypto.subtle in test/unit/canonical.test.ts).
 */
export async function sha256Hex(input: string): Promise<string> {
  // TS types crypto.subtle as always present; in an insecure context it is not.
  const maybeCrypto = (globalThis as unknown as { crypto?: { subtle?: SubtleCrypto } }).crypto;
  const subtle = maybeCrypto?.subtle;
  if (!subtle) {
    // Insecure context (plain http on a LAN/IP host, or restricted browser):
    // SubtleCrypto is unavailable, so derive the same digest in JS instead of
    // throwing "Cannot read properties of undefined (reading 'digest')".
    return sha256HexFallback(input);
  }
  const bytes = new TextEncoder().encode(input);
  const digest = await subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (const b of view) {
    hex += b.toString(16).padStart(2, "0");
  }
  return hex;
}

async function sha256Hex8(input: string): Promise<string> {
  return (await sha256Hex(input)).slice(0, 8);
}

/**
 * Deterministically maps a canonical URL to a Hive-valid permlink:
 *   `${prefix}-${slug}-${sha256(canonicalUrl).slice(0, 8)}`
 * Max length with default prefix "hq": 52 characters (Hive limit: 255).
 */
export async function deriveArticlePermlink(
  rawUrl: string,
  prefix = "hq",
  options: CanonicalizeOptions = {}
): Promise<{ canonicalUrl: string; permlink: string }> {
  if (!VALID_PREFIX_RE.test(prefix)) {
    throw new Error(`Invalid permlink prefix "${prefix}". Must match ${VALID_PREFIX_RE.source}`);
  }

  const canonicalUrl = canonicalizeUrl(rawUrl, options);
  const parsed = new URL(canonicalUrl);
  const slug = slugifyPathname(parsed.pathname);
  const hex8 = await sha256Hex8(canonicalUrl);

  return {
    canonicalUrl,
    permlink: `${prefix}-${slug}-${hex8}`,
  };
}
