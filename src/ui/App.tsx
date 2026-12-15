import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  buildAnchorInitOperations,
  buildCommunityMuteOperation,
  buildReplyOperation,
  buildVoteOperation,
} from "../auth/operations";
import {
  getRegisteredSigners,
  loadSavedSession,
  saveSession,
} from "../auth/providers";
import {
  formatHiveBroadcastError,
  type AuthSession,
  type HiveSignerAdapter,
} from "../auth/types";
import { resolveThreadTarget, type ResolvedThreadTarget, type WidgetConfig } from "../core/config";
import { buildCommentTree } from "../core/tree";
import { HiveRpcClient } from "../rpc/client";
import type { CommentNode, HiveBridgePost, SortOrder } from "../shared/types";
import { AuthModal } from "./AuthModal";
import { CommentItem } from "./CommentItem";
import { Composer } from "./Composer";

interface AppProps {
  config: WidgetConfig;
  activated: boolean;
}

type LoadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "uninitialized"; target: ResolvedThreadTarget; endpoint: string }
  | {
      status: "loaded";
      target: ResolvedThreadTarget;
      endpoint: string;
      posts: Record<string, HiveBridgePost>;
      approachingReplyCap: boolean;
    }
  | { status: "error"; message: string };

const RECONCILE_DELAY_MS = 3_500;
const COMMENT_COOLDOWN_MS = 3_500;

export function App({ config, activated }: AppProps) {
  const [sort, setSort] = useState<SortOrder>(config.sort);
  const [manualLoad, setManualLoad] = useState(config.lazy !== "click");
  const [state, setState] = useState<LoadState>({ status: "idle" });
  const [session, setSession] = useState<AuthSession | null>(() => loadSavedSession());
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [cooldownUntilMs, setCooldownUntilMs] = useState(0);
  const [initBusy, setInitBusy] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);

  const activeAdapterRef = useRef<HiveSignerAdapter | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reconcileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Memoize the RPC client by endpoint-list CONTENT so non-identity config
  // changes (theme, sort, min-rep, avatars...) never recreate it or re-fetch.
  const rpcKey = config.rpc.join(",");
  const rpc = useMemo(() => new HiveRpcClient({ endpoints: rpcKey.split(",") }), [rpcKey]);
  const providers = useMemo(() => getRegisteredSigners(rpc), [rpc]);

  // Dynamic attribute sync: host pages may mutate <hive-qus> attributes
  // (sort / lazy) after mount via element.setAttribute().
  useEffect(() => {
    setSort(config.sort);
  }, [config.sort]);

  useEffect(() => {
    if (config.lazy !== "click") {
      setManualLoad(true);
    }
  }, [config.lazy]);

  const resolveActiveAdapter = useCallback((): HiveSignerAdapter => {
    if (activeAdapterRef.current) return activeAdapterRef.current;
    if (!session) throw new Error("Sign in with a Hive wallet first.");
    const found = providers.find((p) => p.id === session.provider);
    if (!found || !found.isAvailable()) {
      throw new Error("Your Hive signer is no longer available. Please sign in again.");
    }
    activeAdapterRef.current = found;
    return found;
  }, [providers, session]);

  const loadDiscussion = useCallback(
    async (silent = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (!silent) {
        setState({ status: "loading" });
      }

      try {
        const target = await resolveThreadTarget(config);
        const res = await rpc.getDiscussion(target.author, target.permlink, {
          observer: target.author,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        if (res.status === "uninitialized") {
          setState({ status: "uninitialized", target, endpoint: res.endpoint });
          return;
        }

        setState({
          status: "loaded",
          target,
          endpoint: res.endpoint,
          posts: res.posts,
          approachingReplyCap: res.approachingReplyCap,
        });
      } catch (err) {
        if (controller.signal.aborted || silent) return;
        const message = err instanceof Error ? err.message : "Failed to load Hive comments.";
        setState({ status: "error", message });
      }
    },
    // Re-fetch ONLY when thread identity changes (author/permlink/container/
    // canonical URL/prefix/http-policy/endpoints) — not on cosmetic changes.
    // loadDiscussion only consumes these identity fields from config.
    [config.author, config.permlink, config.containerPermlink, config.canonicalUrl, config.permlinkPrefix, config.allowHttpCanonical, rpc]
  );

  const scheduleReconcile = useCallback(() => {
    if (reconcileTimerRef.current) clearTimeout(reconcileTimerRef.current);
    reconcileTimerRef.current = setTimeout(() => {
      void loadDiscussion(true);
    }, RECONCILE_DELAY_MS);
  }, [loadDiscussion]);

  useEffect(() => {
    if (!activated || !manualLoad) return;
    void loadDiscussion(false);
    return () => {
      abortRef.current?.abort();
      if (reconcileTimerRef.current) clearTimeout(reconcileTimerRef.current);
    };
  }, [activated, manualLoad, loadDiscussion]);

  const tree = useMemo(() => {
    if (state.status !== "loaded") return null;
    return buildCommentTree(state.posts, {
      anchorAuthor: state.target.author,
      anchorPermlink: state.target.permlink,
      minRep: config.minRep,
      sort,
    });
  }, [state, config.minRep, sort]);

  const isOwner = session !== null && session.username === config.author;
  const effectiveCommunity = config.community || tree?.anchor?.community || "";
  const canModerate = isOwner && /^hive-\d{6}$/.test(effectiveCommunity);

  const postReply = useCallback(
    async (parentAuthor: string, parentPermlink: string, body: string) => {
      if (!session || state.status !== "loaded") {
        throw new Error("Sign in before posting.");
      }

      const adapter = resolveActiveAdapter();
      const { permlink, operation } = buildReplyOperation({
        author: session.username,
        parentAuthor,
        parentPermlink,
        body,
        canonicalUrl: state.target.canonicalUrl,
      });

      try {
        await adapter.broadcastPosting(session.username, [operation]);
      } catch (err) {
        throw new Error(formatHiveBroadcastError(err));
      }

      setCooldownUntilMs(Date.now() + COMMENT_COOLDOWN_MS);

      // Optimistic insertion until chain state reconciles after 1 Hive block.
      const optimisticKey = `${session.username}/${permlink}`;
      const optimisticPost: HiveBridgePost = {
        author: session.username,
        permlink,
        parent_author: parentAuthor,
        parent_permlink: parentPermlink,
        body,
        created: new Date().toISOString().slice(0, 19),
        depth: 1,
        children: 0,
        // Never let a fresh reply self-collapse under data-min-rep > 50.
        author_reputation: Math.max(50, config.minRep),
        stats: { total_votes: 0 },
      };

      setState((prev) =>
        prev.status === "loaded"
          ? { ...prev, posts: { ...prev.posts, [optimisticKey]: optimisticPost } }
          : prev
      );
      scheduleReconcile();
    },
    [session, state, resolveActiveAdapter, scheduleReconcile]
  );

  const handleInitThread = async (): Promise<void> => {
    if (!session || state.status !== "uninitialized") return;
    setInitBusy(true);
    setInitError(null);
    try {
      const adapter = resolveActiveAdapter();
      const ops = buildAnchorInitOperations({
        author: session.username,
        containerPermlink: config.containerPermlink,
        articlePermlink: state.target.permlink,
        canonicalUrl: state.target.canonicalUrl,
        pageTitle: document.title || state.target.canonicalUrl,
      });
      await adapter.broadcastPosting(session.username, ops);
      setCooldownUntilMs(Date.now() + COMMENT_COOLDOWN_MS);

      const anchorKey = `${session.username}/${state.target.permlink}`;
      const anchorPost: HiveBridgePost = {
        author: session.username,
        permlink: state.target.permlink,
        parent_author: session.username,
        parent_permlink: config.containerPermlink,
        body: "",
        created: new Date().toISOString().slice(0, 19),
        depth: 0,
        children: 0,
      };
      setState({
        status: "loaded",
        target: state.target,
        endpoint: state.endpoint,
        posts: { [anchorKey]: anchorPost },
        approachingReplyCap: false,
      });
      scheduleReconcile();
    } catch (err) {
      setInitError(formatHiveBroadcastError(err));
    } finally {
      setInitBusy(false);
    }
  };

  const handleVote = useCallback(
    async (target: CommentNode) => {
      if (!session) throw new Error("Sign in before voting.");
      const adapter = resolveActiveAdapter();
      const op = buildVoteOperation({
        voter: session.username,
        author: target.author,
        permlink: target.permlink,
        weight: 10000,
      });
      try {
        await adapter.broadcastPosting(session.username, [op]);
      } catch (err) {
        throw new Error(formatHiveBroadcastError(err));
      }
      scheduleReconcile();
    },
    [session, resolveActiveAdapter, scheduleReconcile]
  );

  const handleMute = useCallback(
    async (target: CommentNode) => {
      if (!session || !canModerate) throw new Error("Moderator permission required.");
      const adapter = resolveActiveAdapter();
      const op = buildCommunityMuteOperation({
        moderator: session.username,
        community: effectiveCommunity,
        targetAuthor: target.author,
        targetPermlink: target.permlink,
      });
      try {
        await adapter.broadcastPosting(session.username, [op]);
      } catch (err) {
        throw new Error(formatHiveBroadcastError(err));
      }

      // Optimistically mark muted in local state.
      setState((prev) => {
        if (prev.status !== "loaded") return prev;
        const existing = prev.posts[target.key];
        if (!existing) return prev;
        return {
          ...prev,
          posts: {
            ...prev.posts,
            [target.key]: {
              ...existing,
              stats: { ...existing.stats, gray: true },
            },
          },
        };
      });
      scheduleReconcile();
    },
    [session, canModerate, effectiveCommunity, resolveActiveAdapter, scheduleReconcile]
  );

  const countLabel =
    tree !== null
      ? `${String(tree.visibleCount)} ${tree.visibleCount === 1 ? "Comment" : "Comments"}`
      : "Comments";

  const onChainUrl =
    state.status === "loaded"
      ? `https://peakd.com/@${encodeURIComponent(state.target.author)}/${encodeURIComponent(state.target.permlink)}`
      : null;

  return (
    <section class="hq-root" aria-label="Hive comments">
      <header class="hq-header">
        <h2 class="hq-title">{countLabel}</h2>
        <div class="hq-controls">
          <label for="hq-sort" class="hq-meta">
            Sort:
          </label>
          <select
            id="hq-sort"
            class="hq-select"
            value={sort}
            onChange={(e) => {
              setSort(e.currentTarget.value as SortOrder);
            }}
          >
            <option value="oldest">Oldest</option>
            <option value="newest">Newest</option>
            <option value="votes">Top Voted</option>
          </select>

          {session ? (
            <button
              type="button"
              class="hq-btn"
              onClick={() => {
                activeAdapterRef.current?.disconnect?.();
                activeAdapterRef.current = null;
                setSession(null);
                saveSession(null);
              }}
            >
              Sign out (@{session.username})
            </button>
          ) : (
            <button
              type="button"
              class="hq-btn hq-btn-primary"
              onClick={() => {
                setAuthModalOpen(true);
              }}
            >
              Sign in with Hive
            </button>
          )}
        </div>
      </header>

      {!manualLoad ? (
        <div class="hq-state">
          <button
            type="button"
            class="hq-btn hq-btn-primary"
            onClick={() => {
              setManualLoad(true);
            }}
          >
            Load Hive Comments
          </button>
        </div>
      ) : state.status === "loading" || state.status === "idle" ? (
        <div class="hq-state" role="status">
          Loading comments from Hive…
        </div>
      ) : state.status === "error" ? (
        <div class="hq-state hq-state-error" role="alert">
          <p>{state.message}</p>
          <button
            type="button"
            class="hq-btn"
            onClick={() => {
              void loadDiscussion(false);
            }}
          >
            Retry
          </button>
        </div>
      ) : state.status === "uninitialized" ? (
        <div class="hq-state">
          <p>Comments are not initialized on Hive for this page yet.</p>
          {session && !isOwner && config.containerPermlink ? (
            <p class="hq-meta">Only @{config.author} can initialize this thread.</p>
          ) : null}
          {isOwner && config.containerPermlink ? (
            <>
              <button
                type="button"
                class="hq-btn hq-btn-primary"
                disabled={initBusy}
                onClick={() => void handleInitThread()}
              >
                {initBusy ? "Initializing Thread…" : "Initialize Thread"}
              </button>
              {initError ? (
                <div class="hq-inline-error" role="alert">
                  {initError}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : (
        <>
          {state.approachingReplyCap ? (
            <div class="hq-banner" role="status">
              This discussion is approaching Hivemind&apos;s 2,000-reply display limit.
            </div>
          ) : null}

          {session ? (
            <Composer
              username={session.username}
              cooldownUntilMs={cooldownUntilMs}
              onSubmit={(body) => postReply(state.target.author, state.target.permlink, body)}
            />
          ) : null}

          {tree && tree.comments.length > 0 ? (
            <ul class="hq-list">
              {tree.comments.map((node) => (
                <CommentItem
                  key={node.key}
                  node={node}
                  avatarMode={config.avatars}
                  avatarProxy={config.avatarProxy}
                  currentUser={session?.username ?? null}
                  enableVotes={config.enableVotes}
                  canModerate={canModerate}
                  cooldownUntilMs={cooldownUntilMs}
                  onReply={(parent, body) => postReply(parent.author, parent.permlink, body)}
                  onVote={handleVote}
                  onMute={handleMute}
                />
              ))}
            </ul>
          ) : (
            <div class="hq-state">No comments yet.</div>
          )}
        </>
      )}

      {authModalOpen ? (
        <AuthModal
          providers={providers}
          hasHost={config.hasHost}
          signupUrl={config.signupUrl}
          onSuccess={(newSession, adapter) => {
            activeAdapterRef.current = adapter;
            setSession(newSession);
            if (newSession.provider !== "hiveauth") {
              saveSession(newSession);
            }
            setAuthModalOpen(false);
          }}
          onClose={() => {
            setAuthModalOpen(false);
          }}
        />
      ) : null}

      <footer class="hq-footer">
        <span>Powered by Hivequs · Hive Blockchain</span>
        {onChainUrl ? (
          <a href={onChainUrl} target="_blank" rel="noopener noreferrer">
            View thread on Hive
          </a>
        ) : null}
      </footer>
    </section>
  );
}
