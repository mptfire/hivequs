import { useEffect, useState } from "preact/hooks";
import { MAX_MARKDOWN_CHARS, renderCommentMarkdown } from "../core/markdown";

interface ComposerProps {
  username: string;
  placeholder?: string;
  submitLabel?: string;
  cooldownUntilMs: number;
  onSubmit: (body: string) => Promise<void>;
  onCancel?: () => void;
}

export function Composer({
  username,
  placeholder = "Write a comment (Markdown supported)…",
  submitLabel = "Post Comment",
  cooldownUntilMs,
  onSubmit,
  onCancel,
}: ComposerProps) {
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const remainingSec = Math.max(0, Math.ceil((cooldownUntilMs - nowMs) / 1000));

  useEffect(() => {
    if (cooldownUntilMs <= Date.now()) return;
    const interval = setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      if (t >= cooldownUntilMs) clearInterval(interval);
    }, 250);
    return () => {
      clearInterval(interval);
    };
  }, [cooldownUntilMs]);

  const handleSubmit = async (e: Event): Promise<void> => {
    e.preventDefault();
    const trimmed = body.trim();
    if (!trimmed) {
      setError("Comment cannot be empty.");
      return;
    }
    if (trimmed.length > MAX_MARKDOWN_CHARS) {
      setError(`Comment exceeds ${String(MAX_MARKDOWN_CHARS)} character limit.`);
      return;
    }
    if (remainingSec > 0) return;

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      setBody("");
      setPreview(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish comment.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form class="hq-composer" onSubmit={(e) => void handleSubmit(e)}>
      <div class="hq-composer-tabs">
        <span class="hq-meta">Commenting as @{username}</span>
        <div class="hq-controls">
          <button
            type="button"
            class={`hq-btn ${!preview ? "hq-btn-active" : ""}`}
            onClick={() => {
              setPreview(false);
            }}
          >
            Write
          </button>
          <button
            type="button"
            class={`hq-btn ${preview ? "hq-btn-active" : ""}`}
            onClick={() => {
              setPreview(true);
            }}
          >
            Preview
          </button>
        </div>
      </div>

      {preview ? (
        <div class="hq-preview hq-body">
          {body.trim().length > 0 ? (
            renderCommentMarkdown(body)
          ) : (
            <span class="hq-meta">Nothing to preview.</span>
          )}
        </div>
      ) : (
        <textarea
          class="hq-textarea"
          rows={4}
          maxLength={MAX_MARKDOWN_CHARS}
          value={body}
          placeholder={placeholder}
          disabled={submitting}
          onInput={(e) => {
            setBody(e.currentTarget.value);
          }}
        />
      )}

      {error ? (
        <div class="hq-inline-error" role="alert">
          {error}
        </div>
      ) : null}

      <div class="hq-composer-footer">
        <span class="hq-meta">
          {body.length} / {MAX_MARKDOWN_CHARS}
        </span>
        <div class="hq-controls">
          {onCancel ? (
            <button type="button" class="hq-btn" onClick={onCancel} disabled={submitting}>
              Cancel
            </button>
          ) : null}
          <button
            type="submit"
            class="hq-btn hq-btn-primary"
            disabled={submitting || remainingSec > 0 || body.trim().length === 0}
          >
            {submitting
              ? "Broadcasting…"
              : remainingSec > 0
                ? `Wait ${String(remainingSec)}s…`
                : submitLabel}
          </button>
        </div>
      </div>
    </form>
  );
}
