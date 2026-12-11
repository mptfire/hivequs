import { useState } from "preact/hooks";
import type { AvatarMode } from "../core/config";
import { renderCommentMarkdown } from "../core/markdown";
import type { CommentNode } from "../shared/types";
import { Composer } from "./Composer";

interface CommentItemProps {
  node: CommentNode;
  avatarMode: AvatarMode;
  avatarProxy: string;
  currentUser: string | null;
  enableVotes: boolean;
  canModerate: boolean;
  cooldownUntilMs: number;
  onReply: (parent: CommentNode, body: string) => Promise<void>;
  onVote: (target: CommentNode) => Promise<void>;
  onMute: (target: CommentNode) => Promise<void>;
}

function accountHueBucket(author: string): string {
  let hash = 0;
  for (let i = 0; i < author.length; i++) {
    hash = (hash * 31 + author.charCodeAt(i)) >>> 0;
  }
  return String(hash % 6);
}

function accountInitials(author: string): string {
  const clean = author.replace(/[^a-z0-9]/gi, "").toUpperCase();
  return clean.slice(0, 2) || "HV";
}

function formatDate(epochMs: number): string {
  if (epochMs <= 0) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toISOString().slice(0, 10);
  }
}

function buildAvatarUrl(author: string, mode: AvatarMode, proxyPrefix: string): string | null {
  const safeAuthor = encodeURIComponent(author);
  if (mode === "initials") return null;
  if (mode === "proxy") {
    if (!proxyPrefix) return null;
    const safePrefix =
      (proxyPrefix.startsWith("/") && !proxyPrefix.startsWith("//")) ||
      proxyPrefix.startsWith("https://") ||
      proxyPrefix.startsWith("http://");
    if (!safePrefix) return null;
    const base = proxyPrefix.endsWith("/") ? proxyPrefix : `${proxyPrefix}/`;
    return `${base}${safeAuthor}`;
  }
  return `https://images.hive.blog/u/${safeAuthor}/avatar/small`;
}

function Avatar({
  author,
  mode,
  proxyPrefix,
}: {
  author: string;
  mode: AvatarMode;
  proxyPrefix: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = failed ? null : buildAvatarUrl(author, mode, proxyPrefix);

  if (!src) {
    return (
      <span class="hq-avatar-initials" data-hue={accountHueBucket(author)} aria-hidden="true">
        {accountInitials(author)}
      </span>
    );
  }

  return (
    <img
      class="hq-avatar"
      src={src}
      alt={`@${author}`}
      width={28}
      height={28}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

export { buildAvatarUrl, Avatar };

export function CommentItem({
  node,
  avatarMode,
  avatarProxy,
  currentUser,
  enableVotes,
  canModerate,
  cooldownUntilMs,
  onReply,
  onVote,
  onMute,
}: CommentItemProps) {
  const [revealed, setRevealed] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [voted, setVoted] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isPlaceholder = node.visibility !== "visible";
  const isCollapsed = !isPlaceholder && node.collapsedByRep && !revealed;
  const clampedChildren = node.depth >= 6;
  const profileUrl = `https://peakd.com/@${encodeURIComponent(node.author)}`;

  const handleVote = async (): Promise<void> => {
    setActionBusy(true);
    setActionError(null);
    try {
      await onVote(node);
      setVoted(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Vote failed.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleMute = async (): Promise<void> => {
    setActionBusy(true);
    setActionError(null);
    try {
      await onMute(node);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Mute failed.");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <li class="hq-comment" data-comment-key={node.key} data-depth={String(node.visualDepth)}>
      {isPlaceholder ? (
        <div class="hq-placeholder">
          {node.visibility === "muted"
            ? "[Comment hidden by moderator]"
            : "[Comment deleted]"}
        </div>
      ) : isCollapsed ? (
        <div class="hq-collapsed-row">
          <span>
            Comment from @{node.author} collapsed (reputation {Math.floor(node.reputation)})
          </span>
          <button
            type="button"
            class="hq-btn"
            onClick={() => {
              setRevealed(true);
            }}
          >
            Show
          </button>
        </div>
      ) : (
        <article>
          <header class="hq-comment-head">
            <Avatar author={node.author} mode={avatarMode} proxyPrefix={avatarProxy} />
            <a class="hq-author" href={profileUrl} target="_blank" rel="noopener noreferrer">
              @{node.author}
            </a>
            <span class="hq-rep" title="Hive account reputation">
              {Math.floor(node.reputation)}
            </span>
            {node.createdMs > 0 ? (
              <time class="hq-meta" datetime={new Date(node.createdMs).toISOString()}>
                {formatDate(node.createdMs)}
              </time>
            ) : null}
            {node.netVotes > 0 ? (
              <span class="hq-meta">
                · {node.netVotes} {node.netVotes === 1 ? "vote" : "votes"}
              </span>
            ) : null}
            {node.depth > 6 || node.isOrphan ? (
              <span class="hq-reply-context">· in reply to @{node.parentAuthor}</span>
            ) : null}
          </header>

          <div class="hq-body">{renderCommentMarkdown(node.body)}</div>

          {currentUser ? (
            <div class="hq-actions">
              <button
                type="button"
                class="hq-action-btn"
                onClick={() => {
                  setReplyOpen((open) => !open);
                }}
              >
                Reply
              </button>
              {enableVotes ? (
                <button
                  type="button"
                  class="hq-action-btn"
                  disabled={actionBusy || voted}
                  onClick={() => void handleVote()}
                >
                  {voted ? "Upvoted" : "Upvote"}
                </button>
              ) : null}
              {canModerate ? (
                <button
                  type="button"
                  class="hq-action-btn hq-action-danger"
                  disabled={actionBusy}
                  onClick={() => void handleMute()}
                >
                  Mute Comment
                </button>
              ) : null}
            </div>
          ) : null}

          {actionError ? (
            <div class="hq-inline-error" role="alert">
              {actionError}
            </div>
          ) : null}

          {replyOpen && currentUser ? (
            <Composer
              username={currentUser}
              placeholder={`Reply to @${node.author}…`}
              submitLabel="Post Reply"
              cooldownUntilMs={cooldownUntilMs}
              onCancel={() => {
                setReplyOpen(false);
              }}
              onSubmit={async (body) => {
                await onReply(node, body);
                setReplyOpen(false);
              }}
            />
          ) : null}
        </article>
      )}

      {node.replies.length > 0 ? (
        <ul class="hq-replies" data-clamped={clampedChildren ? "true" : "false"}>
          {node.replies.map((reply) => (
            <CommentItem
              key={reply.key}
              node={reply}
              avatarMode={avatarMode}
              avatarProxy={avatarProxy}
              currentUser={currentUser}
              enableVotes={enableVotes}
              canModerate={canModerate}
              cooldownUntilMs={cooldownUntilMs}
              onReply={onReply}
              onVote={onVote}
              onMute={onMute}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
