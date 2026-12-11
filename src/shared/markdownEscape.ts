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
