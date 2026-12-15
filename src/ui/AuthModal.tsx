import { useEffect, useRef, useState } from "preact/hooks";
import type {
  AuthSession,
  HiveAuthWaitEvent,
  HiveSignerAdapter,
  SignerProviderId,
} from "../auth/types";
import { formatHiveBroadcastError } from "../auth/types";
import { sanitizeSignupUrl } from "../core/config";

interface AuthModalProps {
  providers: readonly HiveSignerAdapter[];
  hasHost: string;
  /** Opt-in signup link (data-signup-url). Absent or invalid = render nothing. */
  signupUrl?: string;
  onSuccess: (session: AuthSession, adapter: HiveSignerAdapter) => void;
  onClose: () => void;
}

export function AuthModal({ providers, hasHost, signupUrl, onSuccess, onClose }: AuthModalProps) {
  // Defence in depth: the config layer already sanitises this, but a caller can
  // pass signupUrl directly — never render an unsafe scheme.
  const safeSignupUrl = sanitizeSignupUrl(signupUrl ?? "");
  const availableLocal = providers.filter((p) => p.isAvailable());
  const defaultProvider: SignerProviderId = availableLocal[0]?.id ?? "hiveauth";

  const [username, setUsername] = useState("");
  const [selected, setSelected] = useState<SignerProviderId>(defaultProvider);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authWait, setAuthWait] = useState<HiveAuthWaitEvent | null>(null);
  const [qrMatrix, setQrMatrix] = useState<boolean[][] | null>(null);

  // Aborts an in-flight login so a late auth_ack can never fire onSuccess
  // after the modal was cancelled or unmounted.
  const abortRef = useRef<AbortController | null>(null);
  // Restore focus to the trigger element on close (a11y: the opener keeps
  // keyboard context after the dialog disappears).
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      // Only restore while the trigger is still connected — otherwise the
      // browser would throw or focus nothing.
      const trigger = restoreFocusRef.current;
      if (trigger && trigger.isConnected) trigger.focus();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") closeAndAbort();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // closeAndAbort/onClose are intentionally captured from the first render:
    // the modal closes exactly once, so a stale onClose cannot double-fire.
    // eslint-disable-next-line -- no exhaustive-deps rule in this repo's config
  }, []);

  const closeAndAbort = (): void => {
    abortRef.current?.abort();
    abortRef.current = null;
    onClose();
  };

  const handleLogin = async (e: Event): Promise<void> => {
    e.preventDefault();
    const cleanUser = username.trim().replace(/^@/, "").toLowerCase();
    if (!cleanUser) {
      setError("Please enter your Hive username.");
      return;
    }

    setBusy(true);
    setError(null);
    setAuthWait(null);
    setQrMatrix(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let adapter: HiveSignerAdapter | undefined;

      if (selected === "hiveauth") {
        // Lazy-load HiveAuth WebCrypto + WebSocket + QR generator chunk.
        const mod = await import("../auth/hiveauth");
        adapter = mod.createHiveAuthAdapter({ host: hasHost });
        const session = await adapter.connect(cleanUser, {
          signal: controller.signal,
          onAuthWait: (evt) => {
            setAuthWait(evt);
            setQrMatrix(mod.buildQrMatrix(evt.uri));
          },
        });
        // Browser/HiveAuth adapters that honor the signal already rejected;
        // this guard covers adapters resolving after an explicit cancel.
        if (controller.signal.aborted) return;
        onSuccess(session, adapter);
        return;
      }

      adapter = providers.find((p) => p.id === selected);
      if (!adapter || !adapter.isAvailable()) {
        throw new Error("Selected Hive signer extension is not detected in this browser.");
      }

      const session = await adapter.connect(cleanUser, { signal: controller.signal });
      // Extensions ignore AbortSignal: a late Approve after Cancel must not
      // fire onSuccess into a closed modal.
      if (controller.signal.aborted) return;
      onSuccess(session, adapter);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(formatHiveBroadcastError(err));
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  return (
    <div
      class="hq-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Sign in with Hive"
      onClick={(e) => {
        // Backdrop-only dismissal: clicks inside the dialog bubble with a
        // different target and must not close the modal.
        if (e.target === e.currentTarget) closeAndAbort();
      }}
    >
      <div class="hq-modal">
        <header class="hq-header">
          <h3 class="hq-title">Sign in with Hive (Posting Key Only)</h3>
          <button type="button" class="hq-btn" onClick={closeAndAbort} aria-label="Close">
            ×
          </button>
        </header>

        <form onSubmit={(e) => void handleLogin(e)}>
          <label class="hq-field">
            <span class="hq-meta">Hive Username</span>
            <input
              type="text"
              class="hq-input"
              placeholder="e.g. alice"
              autoComplete="username"
              value={username}
              disabled={busy}
              onInput={(e) => {
                setUsername(e.currentTarget.value);
              }}
            />
          </label>

          <fieldset class="hq-provider-list">
            <legend class="hq-meta">Signer</legend>
            {providers.map((p) => {
              const ready = p.isAvailable();
              return (
                <label key={p.id} class={`hq-provider-opt ${ready ? "" : "hq-provider-disabled"}`}>
                  <input
                    type="radio"
                    name="hq-provider"
                    value={p.id}
                    checked={selected === p.id}
                    disabled={!ready || busy}
                    onChange={() => {
                      setSelected(p.id);
                    }}
                  />
                  <span>{p.label}</span>
                  <span class="hq-meta">{ready ? "Detected" : "Not detected"}</span>
                </label>
              );
            })}

            <label class="hq-provider-opt">
              <input
                type="radio"
                name="hq-provider"
                value="hiveauth"
                checked={selected === "hiveauth"}
                disabled={busy}
                onChange={() => {
                  setSelected("hiveauth");
                }}
              />
              <span>HiveAuth (Mobile QR / App)</span>
              <span class="hq-meta">Remote PKSA</span>
            </label>
          </fieldset>

          {authWait ? (
            <div class="hq-qr-box">
              <p class="hq-meta">Approve the login request in Keychain Mobile or HiveAuth:</p>
              {qrMatrix ? (
                <svg
                  class="hq-qr-svg"
                  viewBox={`0 0 ${String(qrMatrix.length + 4)} ${String(qrMatrix.length + 4)}`}
                  role="img"
                  aria-label="HiveAuth login QR code"
                >
                  <rect width="100%" height="100%" fill="#ffffff" />
                  {qrMatrix.flatMap((row, rIdx) =>
                    row.map((dark, cIdx) =>
                      dark ? (
                        <rect
                          key={`${String(rIdx)}-${String(cIdx)}`}
                          x={cIdx + 2}
                          y={rIdx + 2}
                          width={1}
                          height={1}
                          fill="#000000"
                        />
                      ) : null
                    )
                  )}
                </svg>
              ) : null}
              <a class="hq-btn" href={authWait.uri}>
                Open in Mobile Wallet
              </a>
            </div>
          ) : null}

          {error ? (
            <div class="hq-inline-error" role="alert" aria-live="polite">
              {error}
            </div>
          ) : null}

          {safeSignupUrl ? (
            <div class="hq-signup-row">
              <span class="hq-meta">New to Hive? </span>
              <a
                class="hq-signup-link"
                href={safeSignupUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Create an account →
              </a>
            </div>
          ) : null}

          <div class="hq-composer-footer">
            <button type="button" class="hq-btn" onClick={closeAndAbort}>
              Cancel
            </button>
            <button type="submit" class="hq-btn hq-btn-primary" disabled={busy}>
              {busy ? "Waiting for signer…" : "Sign In"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
