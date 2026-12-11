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

async function sha256Hex8(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < 4; i++) {
    hex += (view[i] ?? 0).toString(16).padStart(2, "0");
  }
  return hex;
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
