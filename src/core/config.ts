import { DEFAULT_HIVE_RPC_ENDPOINTS } from "../rpc/client";
import { deriveArticlePermlink } from "../shared/canonical";
import type { SortOrder } from "../shared/types";

export type AvatarMode = "hive" | "initials" | "proxy";
export type ThemeMode = "auto" | "light" | "dark";
export type LazyMode = "immediate" | "visible" | "click";

export interface WidgetConfig {
  author: string;
  permlink: string;
  containerPermlink: string;
  canonicalUrl: string;
  community: string;
  rpc: readonly string[];
  avatars: AvatarMode;
  avatarProxy: string;
  enableVotes: boolean;
  minRep: number;
  sort: SortOrder;
  theme: ThemeMode;
  lazy: LazyMode;
  permlinkPrefix: string;
  allowHttpCanonical: boolean;
  hasHost: string;
}

export interface ResolvedThreadTarget {
  mode: "explicit" | "container";
  author: string;
  permlink: string;
  canonicalUrl: string;
}

export const CONFIG_ATTRS = [
  "author",
  "permlink",
  "container-permlink",
  "canonical-url",
  "community",
  "rpc",
  "avatars",
  "avatar-proxy",
  "enable-votes",
  "min-rep",
  "sort",
  "theme",
  "lazy",
  "permlink-prefix",
  "allow-http-canonical",
  "has-host",
] as const;

type ConfigAttrName = (typeof CONFIG_ATTRS)[number];

function readMetaConfig(doc: Document, name: ConfigAttrName): string | null {
  const el = doc.querySelector<HTMLMetaElement>(`meta[name="hivequs:${name}"]`);
  const content = el?.content.trim();
  return content && content.length > 0 ? content : null;
}

function readAttr(
  host: HTMLElement,
  scriptEl: HTMLScriptElement | null,
  doc: Document,
  name: ConfigAttrName
): string | null {
  const hostVal = host.getAttribute(name)?.trim();
  if (hostVal !== undefined && hostVal.length > 0) return hostVal;

  const dataVal = scriptEl?.getAttribute(`data-${name}`)?.trim();
  if (dataVal !== undefined && dataVal.length > 0) return dataVal;

  return readMetaConfig(doc, name);
}

function parseBool(raw: string | null, fallback: boolean): boolean {
  if (raw === null) return fallback;
  const lower = raw.toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes") return true;
  if (lower === "false" || lower === "0" || lower === "no") return false;
  return fallback;
}

function parseNumber(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseEnum<T extends string>(
  raw: string | null,
  allowed: readonly T[],
  fallback: T
): T {
  if (raw === null) return fallback;
  const lower = raw.toLowerCase() as T;
  return allowed.includes(lower) ? lower : fallback;
}

function resolveDefaultCanonicalUrl(doc: Document, win: Window): string {
  const ogUrl = doc.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content.trim();
  if (ogUrl) return ogUrl;

  const linkCanonical = doc
    .querySelector<HTMLLinkElement>('link[rel="canonical"]')
    ?.getAttribute("href")
    ?.trim();
  if (linkCanonical) {
    try {
      return new URL(linkCanonical, win.location.href).href;
    } catch {
      // Fall through to location.
    }
  }

  return `${win.location.origin}${win.location.pathname}`;
}

export function resolveWidgetConfig(
  host: HTMLElement,
  scriptEl: HTMLScriptElement | null = null,
  doc: Document = document,
  win: Window = window
): WidgetConfig {
  const rawAuthor = readAttr(host, scriptEl, doc, "author") ?? "";
  const author = rawAuthor.replace(/^@/, "").toLowerCase();

  const rawRpc = readAttr(host, scriptEl, doc, "rpc");
  const rpc = rawRpc
    ? rawRpc
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_HIVE_RPC_ENDPOINTS;

  const canonicalUrl =
    readAttr(host, scriptEl, doc, "canonical-url") ?? resolveDefaultCanonicalUrl(doc, win);

  return {
    author,
    permlink: (readAttr(host, scriptEl, doc, "permlink") ?? "").toLowerCase(),
    containerPermlink: (readAttr(host, scriptEl, doc, "container-permlink") ?? "").toLowerCase(),
    canonicalUrl,
    community: (readAttr(host, scriptEl, doc, "community") ?? "").toLowerCase(),
    rpc,
    avatars: parseEnum<AvatarMode>(
      readAttr(host, scriptEl, doc, "avatars"),
      ["hive", "initials", "proxy"],
      "hive"
    ),
    avatarProxy: readAttr(host, scriptEl, doc, "avatar-proxy") ?? "",
    enableVotes: parseBool(readAttr(host, scriptEl, doc, "enable-votes"), false),
    minRep: parseNumber(readAttr(host, scriptEl, doc, "min-rep"), 25),
    sort: parseEnum<SortOrder>(
      readAttr(host, scriptEl, doc, "sort"),
      ["oldest", "newest", "votes"],
      "oldest"
    ),
    theme: parseEnum<ThemeMode>(
      readAttr(host, scriptEl, doc, "theme"),
      ["auto", "light", "dark"],
      "auto"
    ),
    lazy: parseEnum<LazyMode>(
      readAttr(host, scriptEl, doc, "lazy"),
      ["immediate", "visible", "click"],
      "visible"
    ),
    permlinkPrefix: (readAttr(host, scriptEl, doc, "permlink-prefix") ?? "hq").toLowerCase(),
    allowHttpCanonical: parseBool(readAttr(host, scriptEl, doc, "allow-http-canonical"), false),
    hasHost: readAttr(host, scriptEl, doc, "has-host") ?? "wss://hive-auth.arcange.eu",
  };
}

export async function resolveThreadTarget(config: WidgetConfig): Promise<ResolvedThreadTarget> {
  if (!config.author) {
    throw new Error('Hivequs requires an "author" attribute (e.g. author="myblog").');
  }

  if (config.permlink) {
    return {
      mode: "explicit",
      author: config.author,
      permlink: config.permlink,
      canonicalUrl: config.canonicalUrl,
    };
  }

  const derived = await deriveArticlePermlink(config.canonicalUrl, config.permlinkPrefix, {
    allowHttp: config.allowHttpCanonical,
  });

  return {
    mode: "container",
    author: config.author,
    permlink: derived.permlink,
    canonicalUrl: derived.canonicalUrl,
  };
}
