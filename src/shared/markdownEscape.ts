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

/** Hard cap for interpolated titles (on-chain body bloat guard). */
export const MAX_ANCHOR_TITLE_CHARS = 200;

export function escapeMarkdownLinkLabel(raw: string, maxLength: number = MAX_ANCHOR_TITLE_CHARS): string {
  const collapsed = raw.replace(/\s+/g, " ").trim().slice(0, maxLength);
  return collapsed.replace(MARKDOWN_LABEL_ESCAPE_RE, (ch) => `\\${ch}`);
}

/**
 * Percent-encodes the characters that break Markdown link destinations in
 * third-party Hive front-ends (parentheses, brackets, angle brackets, spaces).
 * The percent-encoding decodes to the identical URL, so permlink derivation and
 * front-end navigation are unaffected. Applied to canonical URLs embedded in
 * generated anchor bodies — do NOT apply to json_metadata or permlink hashes.
 */
export function escapeMarkdownUrl(raw: string): string {
  return raw.replace(/[\s()[\]<>]/g, (ch) => {
    switch (ch) {
      case " ":
        return "%20";
      case "(": 
        return "%28";
      case ")": 
        return "%29";
      case "[":
        return "%5B";
      case "]":
        return "%5D";
      case "<":
        return "%3C";
      case ">":
        return "%3E";
      default:
        // Tabs, newlines, carriage returns and any other whitespace
        // matched by \s get percent-encoded too (hex-encode the code point).
        return "%" + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");
    }
  });
}