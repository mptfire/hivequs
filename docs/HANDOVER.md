# Hivequs Architecture & Engineering Reference

Binding architectural decisions for the widget, the anchoring model, and the
signer layer. Kept short on purpose: it is the reference the code is reviewed
against, not a tutorial (see `docs/DEPLOYMENT.md` for integration).

## 1. Container model

Hive has no native web-comment anchor. Hivequs publishes anchors as level-1
comments under **yearly container root posts owned by the site author**
(`hivequs-container-YYYY`, roll over at 500 anchors), NOT under global
services (@ecency.waves / @peak.snaps) — this preserves ownership, isolated
feeds, and community `mute_post` moderation.

Key chain facts applied:
- Hivemind caps `bridge.get_discussion` at 2,000 replies → containers shard.
- `(author, permlink)` is globally unique per account → article threads are
  resolved O(1) regardless of which container shard holds them.
- Anchor permlink: `hq-<slug>-<sha256_8(canonicalUrl)>` (≤52 chars).

## 2. Widget architecture

- **Runtime:** Preact (+ hooks, NO `preact/compat`) inside a native
  `<hive-qus>` custom element, Shadow DOM `{mode:"open"}`,
  Constructable Stylesheets (`adoptedStyleSheets`, `<style>` fallback).
- **Hard rule:** `dangerouslySetInnerHTML` banned (ESLint). Markdown compiles
  to allowlisted Preact VNodes only.
- **Config precedence:** element attrs → `<script data-hivequs>` `data-*` →
  `<meta name="hivequs:*">` → defaults.
- **RPC:** zero-dep JSON-RPC 2.0 client; 6s AbortController timeout; ordered
  failover; last healthy endpoint cached in `sessionStorage` (`hivequs:rpc`);
  `-32602`/"does not exist" ⇒ `uninitialized` (no wasted retries); reply-cap
  banner at ≥1950 (Hivemind 2,000 cap).
- **Tree:** flat discussion map → moderated nested tree: `stats.gray/hide` ⇒
  muted (pruned unless visible replies exist → inert placeholder), soft-deleted
  handling, `minRep` collapse (default 25), orphan/cycle promotion, visual
  depth clamp at 6, sort oldest/newest/votes (nested stays chronological).
- **Lazy modes:** `immediate` | `visible` (IntersectionObserver) | `click`.

## 3. Auth & broadcast (Posting-only boundary)

- Type-level operation union admits only `comment`, `comment_options`,
  `vote`, `custom_json(id:"community")`; `assertPostingOnlyOperations`
  re-checks at runtime (custom_json `required_auths` must be empty).
- Providers: **Fire Hive Key Signer** (`window.fireHiveSigner` /
  `window.fire_hive_signer`; 130-char lowercase-hex `requestSignBuffer`
  challenge enforced; sign-only `requestSignTx` → DGP TaPoS header →
  `condenser_api.broadcast_transaction_synchronous`), Keychain, Peak Vault,
  UWP (`window.hive`), HiveAuth (lazy chunk), custom via
  `window.Hivequs.registerSigner`.
- UX guards: 3.5s cooldown, chain-error translation, optimistic insert +
  3.5s (1 block) silent reconcile.
- Sessions: only `{username, provider, signature?, expiresAt}` in
  `sessionStorage`; never keys, never HiveAuth AES keys.

## 4. Build & verification gates

- `scripts/build.ts`: two Vite passes — ESM (HiveAuth split into lazy chunk)
  + single-file IIFE (`inlineDynamicImports`) — then SHA-384 SRI manifest.
- **Budget:** `hivequs.iife.js` ≤ 30 KB gzipped, enforced in the build.
- **E2E:** strict CSP incl. `require-trusted-types-for 'script';
  trusted-types 'none'`; zero violations, zero console/page errors.
- Phase gates 1–4 per the delivery plan; see `01-HANDOVER-SUMMARY.md` in the
  audit package for the current gate status.
