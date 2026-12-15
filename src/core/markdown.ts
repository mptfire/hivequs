import { h, type ComponentChildren, type JSX } from "preact";

export const MAX_MARKDOWN_CHARS = 32_768;
const MAX_URL_CHARS = 2_048;
const MAX_BLOCKQUOTE_DEPTH = 4;
const MAX_INLINE_DEPTH = 6;

const ALLOWED_PROTOCOLS = new Set(["https:", "http:"]);
const BARE_URL_RE = /^https?:\/\/[^\s<>()]+/i;
/**
 * Lookahead cap for the italic/emphasis close-delimiter scan. Without it, a
 * body of many unmatched `_`/`*` openers makes each opener scan to end-of-string
 * (bounded-quadratic within the 32 KB input cap). 2048 spans any legitimate
 * emphasis and keeps the worst case linear-ish per opener.
 */
const MAX_EMPHASIS_SPAN = 2048;

/**
 * Validates and normalizes a user-supplied URL strictly to http:// or https://.
 * Returns null for javascript:, data:, vbscript:, file:, protocol-relative //,
 * or URLs containing ASCII control characters.
 */
export function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_CHARS) return null;

  // Reject ASCII control chars (blocks "java\tscript:", "\n", NUL smuggling).
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }

  if (trimmed.startsWith("//")) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return null;
  // Reject embedded credentials: https://peakd.com@evil.example renders a
  // trusted-looking label but navigates to evil.example (comment phishing).
  if (parsed.username !== "" || parsed.password !== "") return null;
  return parsed.href;
}

function findUnescapedChar(src: string, target: string, from: number, end: number = src.length): number {
  const limit = Math.min(end, src.length);
  for (let i = from; i < limit; i++) {
    const ch = src[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === target) return i;
  }
  return -1;
}

function findMatchingBracket(src: string, openIndex: number): number {
  let depth = 0;
  // Lookahead cap keeps scanning strictly O(n) even for adversarial runs of
  // unmatched "[" followed by a single "](" (PATCH-AUDIT-002 #4).
  const end = Math.min(src.length, openIndex + 512);
  for (let i = openIndex; i < end; i++) {
    const ch = src[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingParen(src: string, openParenIndex: number): number {
  let depth = 0;
  // URLs are capped at MAX_URL_CHARS; +128 slack covers optional titles.
  const end = Math.min(src.length, openParenIndex + MAX_URL_CHARS + 128);
  for (let i = openParenIndex; i < end; i++) {
    const ch = src[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Extracts destination URL from Markdown `(url "optional title")` without
 * allowing attribute injection via title text.
 */
function extractMarkdownDestination(rawInsideParens: string): string {
  const trimmed = rawInsideParens.trim();
  if (trimmed.startsWith("<")) {
    const endAngle = trimmed.indexOf(">");
    if (endAngle > 1) return trimmed.slice(1, endAngle);
  }
  // Split at first ASCII whitespace (ignores optional Markdown link title).
  const spaceIdx = trimmed.search(/\s/);
  return spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9]/.test(ch);
}

function parseInline(
  text: string,
  depth = 0,
  insideLink = false
): ComponentChildren[] {
  if (depth >= MAX_INLINE_DEPTH) return [text];

  // O(n) guard: cache the LAST positions of the delimiters that can close a
  // construct. Once the cursor passes them, no link/image can complete, so we
  // must never re-scan to end-of-string on every unmatched "[" (O(n^2) DoS).
  const lastCloseBracket = text.lastIndexOf("]");
  const lastCloseParen = text.lastIndexOf("(");

  const nodes: ComponentChildren[] = [];
  let textBuf = "";
  let i = 0;

  const flushText = (): void => {
    if (textBuf.length > 0) {
      nodes.push(textBuf);
      textBuf = "";
    }
  };

  while (i < text.length) {
    const ch = text[i] ?? "";

    // 1. Backslash escape
    if (ch === "\\" && i + 1 < text.length) {
      const next = text[i + 1] ?? "";
      if (/[\\`*_{}[\]()#+\-.!~|<>]/.test(next)) {
        textBuf += next;
        i += 2;
        continue;
      }
    }

    // 2. Inline code `...`
    if (ch === "`") {
      const close = text.indexOf("`", i + 1);
      if (close > i + 1) {
        flushText();
        nodes.push(h("code", null, text.slice(i + 1, close)));
        i = close + 1;
        continue;
      }
    }

    // 3. Markdown image ![alt](url) -> NEVER renders <img>; renders safe link chip or plain text
    if (ch === "!" && text[i + 1] === "[") {
      if (lastCloseBracket <= i || lastCloseParen <= i) {
        // No "](...)" can exist after this position: emit literally.
        textBuf += "!";
        i++;
        continue;
      }
      const closeBracket = findMatchingBracket(text, i + 1);
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen !== -1) {
          const alt = text.slice(i + 2, closeBracket).trim();
          const dest = extractMarkdownDestination(text.slice(closeBracket + 2, closeParen));
          const safeUrl = sanitizeHttpUrl(dest);
          flushText();

          if (safeUrl && !insideLink) {
            const label = alt.length > 0 ? alt : new URL(safeUrl).hostname;
            nodes.push(
              h(
                "a",
                {
                  class: "hq-img-link",
                  href: safeUrl,
                  target: "_blank",
                  rel: "noopener noreferrer ugc",
                },
                `[Image: ${label}]`
              )
            );
          } else {
            nodes.push(alt.length > 0 ? `[Image: ${alt}]` : "[Image]");
          }

          i = closeParen + 1;
          continue;
        }
      }
    }

    // 4. Markdown link [label](url)
    if (ch === "[" && !insideLink) {
      if (lastCloseBracket <= i || lastCloseParen <= i) {
        // No "](...)" can exist after this position: emit literally.
        textBuf += ch;
        i++;
        continue;
      }
      const closeBracket = findMatchingBracket(text, i);
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen !== -1) {
          const labelRaw = text.slice(i + 1, closeBracket);
          const dest = extractMarkdownDestination(text.slice(closeBracket + 2, closeParen));
          const safeUrl = sanitizeHttpUrl(dest);
          flushText();

          const labelChildren = parseInline(labelRaw, depth + 1, true);
          if (safeUrl) {
            nodes.push(
              h(
                "a",
                {
                  href: safeUrl,
                  target: "_blank",
                  rel: "noopener noreferrer ugc",
                },
                labelChildren.length > 0 ? labelChildren : safeUrl
              )
            );
          } else {
            // Unsafe URL: keep inert label text only.
            nodes.push(...labelChildren);
          }

          i = closeParen + 1;
          continue;
        }
      }
    }

    // 5. Bold **...**
    if (ch === "*" && text[i + 1] === "*") {
      const close = text.indexOf("**", i + 2);
      if (close > i + 2) {
        flushText();
        nodes.push(h("strong", null, parseInline(text.slice(i + 2, close), depth + 1, insideLink)));
        i = close + 2;
        continue;
      }
    }

    // 6. Strikethrough ~~...~~
    if (ch === "~" && text[i + 1] === "~") {
      const close = text.indexOf("~~", i + 2);
      if (close > i + 2) {
        flushText();
        nodes.push(h("del", null, parseInline(text.slice(i + 2, close), depth + 1, insideLink)));
        i = close + 2;
        continue;
      }
    }

    // 7. Italic *...* or _..._ (underscores require non-word boundaries)
    if (ch === "*" || ch === "_") {
      const validOpen = ch === "*" || !isWordChar(text[i - 1]);
      if (validOpen && text[i + 1] !== ch && text[i + 1] !== " ") {
        const close = findUnescapedChar(text, ch, i + 1, i + 1 + MAX_EMPHASIS_SPAN);
        const validClose =
          close > i + 1 &&
          text[close - 1] !== " " &&
          (ch === "*" || !isWordChar(text[close + 1]));
        if (validClose) {
          flushText();
          nodes.push(h("em", null, parseInline(text.slice(i + 1, close), depth + 1, insideLink)));
          i = close + 1;
          continue;
        }
      }
    }

    // 8. Bare http(s):// autolink (cheap prefix check avoids regex slices on
    //    every "h"-char of adversarial payloads).
    if (!insideLink && (ch === "h" || ch === "H")) {
      const prefix = text.slice(i, i + 4).toLowerCase();
      if (prefix !== "http") {
        textBuf += ch;
        i++;
        continue;
      }
      const match = BARE_URL_RE.exec(text.slice(i));
      if (match) {
        let rawUrl = match[0];
        // Trim common trailing sentence punctuation.
        while (/[.,;:!?'"\]]$/.test(rawUrl)) {
          rawUrl = rawUrl.slice(0, -1);
        }
        const safeUrl = sanitizeHttpUrl(rawUrl);
        if (safeUrl) {
          flushText();
          nodes.push(
            h(
              "a",
              {
                href: safeUrl,
                target: "_blank",
                rel: "noopener noreferrer ugc",
              },
              rawUrl
            )
          );
          i += rawUrl.length;
          continue;
        }
      }
    }

    textBuf += ch;
    i++;
  }

  flushText();
  return nodes;
}

function renderInlineLines(lines: string[]): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    if (idx > 0) out.push(h("br", null));
    out.push(...parseInline(lines[idx] ?? ""));
  }
  return out;
}

function isBlockStart(line: string): boolean {
  const t = line.trimStart();
  return (
    t.startsWith("```") ||
    t.startsWith(">") ||
    /^#{1,6}\s+/.test(t) ||
    /^([-*_])\1{2,}\s*$/.test(t) ||
    /^[-*+]\s+/.test(t) ||
    /^\d+\.\s+/.test(t)
  );
}

function parseBlocks(lines: string[], quoteDepth = 0): JSX.Element[] {
  const blocks: JSX.Element[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      i++;
      continue;
    }

    // 1. Fenced code block ```
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i++;
      }
      if (i < lines.length) i++; // consume closing fence
      blocks.push(h("pre", null, h("code", null, codeLines.join("\n"))));
      continue;
    }

    // 2. Horizontal rule
    if (/^([-*_])\1{2,}\s*$/.test(trimmed)) {
      blocks.push(h("hr", null));
      i++;
      continue;
    }

    // 3. Heading -> rendered as <p><strong> to avoid clobbering host page heading hierarchy
    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push(
        h("p", { class: "hq-heading" }, h("strong", null, parseInline(headingMatch[1] ?? "")))
      );
      i++;
      continue;
    }

    // 4. Blockquote (depth-capped)
    if (trimmed.startsWith(">")) {
      const quotedLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trimStart().startsWith(">")) {
        quotedLines.push((lines[i] ?? "").trimStart().replace(/^>\s?/, ""));
        i++;
      }
      if (quoteDepth < MAX_BLOCKQUOTE_DEPTH) {
        blocks.push(h("blockquote", null, parseBlocks(quotedLines, quoteDepth + 1)));
      } else {
        blocks.push(h("p", null, renderInlineLines(quotedLines)));
      }
      continue;
    }

    // 5. Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: JSX.Element[] = [];
      while (i < lines.length) {
        const match = /^\s*[-*+]\s+(.*)$/.exec(lines[i] ?? "");
        if (!match) break;
        items.push(h("li", null, parseInline(match[1] ?? "")));
        i++;
      }
      blocks.push(h("ul", null, items));
      continue;
    }

    // 6. Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: JSX.Element[] = [];
      while (i < lines.length) {
        const match = /^\s*\d+\.\s+(.*)$/.exec(lines[i] ?? "");
        if (!match) break;
        items.push(h("li", null, parseInline(match[1] ?? "")));
        i++;
      }
      blocks.push(h("ol", null, items));
      continue;
    }

    // 7. Paragraph
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i] ?? "";
      if (cur.trim().length === 0) break;
      if (paraLines.length > 0 && isBlockStart(cur)) break;
      paraLines.push(cur);
      i++;
    }
    blocks.push(h("p", null, renderInlineLines(paraLines)));
  }

  return blocks;
}

/**
 * Renders untrusted Hive comment Markdown strictly into allowlisted Preact VNodes.
 * Never produces raw HTML strings or executes innerHTML.
 */
export function renderCommentMarkdown(rawBody: string): JSX.Element[] {
  const normalized = rawBody.replace(/\r\n?/g, "\n");
  const truncated = normalized.length > MAX_MARKDOWN_CHARS;
  const safeBody = truncated ? normalized.slice(0, MAX_MARKDOWN_CHARS) : normalized;

  const blocks: JSX.Element[] = parseBlocks(safeBody.split("\n"));
  if (truncated) {
    blocks.push(
      h("p", { class: "hq-truncated" }, h("em", null, "[Comment truncated at 32 KB safety limit]"))
    );
  }
  return blocks;
}
