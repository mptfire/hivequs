/**
 * Escapes a title/label before it is interpolated into a Markdown link label
 * (`[label](url)`). Backslash-escapes the characters that could otherwise
 * break out of the label construct or start new Markdown syntax in the
 * published body — both Hive front-ends (remark-based) and the Hivequs
 * widget parser honor backslash escapes, so the label always renders as
 * plain literal text.
 *
 * Used for feed titles (hivequs-sync) and document titles
 * (buildAnchorInitOperations) before they are embedded into on-chain
 * anchor bodies published under the site owner's account.
 */
const MARKDOWN_LABEL_ESCAPE_RE = /[\\[\]()<>]/g;

/**
 * C0 controls, DEL, and Unicode bidirectional control characters. These have no
 * legitimate place in a link label or URL: they permit display spoofing (an RTL
 * override can visually reverse text) and NUL/newline smuggling.
 *
 * U+061C ARABIC LETTER MARK · U+200E/200F LRM/RLM · U+202A–202E
 * LRE/RLE/PDF/LRO/RLO · U+2066–2069 LRI/RLI/FSI/PDI
 */
/* eslint-disable no-control-regex -- stripping control/bidi characters is the intent */
const UNSAFE_CONTROL_RE =
  /[\u0000-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/* eslint-enable no-control-regex */

/** Hard cap for interpolated titles (on-chain body bloat guard). */
export const MAX_ANCHOR_TITLE_CHARS = 200;

export function escapeMarkdownLinkLabel(raw: string, maxLength: number = MAX_ANCHOR_TITLE_CHARS): string {
  const collapsed = raw
    .replace(UNSAFE_CONTROL_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
  return collapsed.replace(MARKDOWN_LABEL_ESCAPE_RE, (ch) => `\\${ch}`);
}

/**
 * Percent-encodes the characters that break Markdown link destinations in
 * third-party Hive front-ends (parentheses, brackets, angle brackets, spaces)
 * and strips control/bidi characters. Uses `encodeURIComponent` so non-ASCII
 * characters become correct UTF-8 sequences (`%E2%80%AE`), never a `%` + UTF-16
 * code unit hex like `%202E`. The result decodes to the same URL, so permlink
 * derivation and front-end navigation are unaffected. Applied to canonical URLs
 * embedded in generated anchor bodies — do NOT apply to json_metadata or
 * permlink hashes.
 */
const MARKDOWN_UNSAFE_URL_CHARS: Readonly<Record<string, string>> = {
  " ": "%20",
  "(": "%28",
  ")": "%29",
  "[": "%5B",
  "]": "%5D",
  "<": "%3C",
  ">": "%3E",
};

export function escapeMarkdownUrl(raw: string): string {
  return raw
    .replace(UNSAFE_CONTROL_RE, "")
    .replace(/[\s()[\]<>]/g, (ch) => {
      // The 7 Markdown-unsafe ASCII chars are mapped explicitly (encodeURIComponent
      // leaves ( ) unescaped). Anything else — e.g. NBSP — goes through
      // encodeURIComponent for a correct UTF-8 percent-encoding.
      const mapped = MARKDOWN_UNSAFE_URL_CHARS[ch];
      return mapped ?? encodeURIComponent(ch);
    });
}
