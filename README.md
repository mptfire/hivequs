# Hivequs

Zero-backend, drop-in **Hive blockchain comment widget** for any website.
One `<script>` tag or one custom element — no server, no database, no tracking.

Threads are anchored as deterministic permlink comments beneath the **site
owner's own Hive account** (yearly sharded containers), so the owner keeps
permanent ownership, isolated feeds, and native Hive community moderation.

## Quick start (dev)

```bash
npm install
npx playwright install chromium firefox webkit
npm run typecheck   # tsc --noEmit (strict + exactOptionalPropertyTypes)
npm run lint        # eslint strictTypeChecked, DOM sinks hard-banned
npm test            # vitest unit suites (canonical, client, tree, xss, cli)
npm run build       # scripts/build.ts -> dist/ + sri-hashes.json (30KB IIFE budget)
npm run test:e2e    # strict CSP + Trusted Types harness (chromium/firefox/webkit)
```

## Integration

```html
<script
  src="/assets/hivequs.iife.js"
  data-hivequs
  data-author="myblog"
  data-container-permlink="hivequs-container-2026"
  data-community="hive-123456"
  data-avatars="initials"
></script>
```

Mode B (no `data-permlink`) derives the article anchor permlink from the
canonical URL: `hq-<slug>-<sha256_8>` — identical derivation in the browser
widget and `hivequs-sync` (shared `src/shared/canonical.ts`).

## Signing (Posting-key only — never Active/Owner)

| Provider | Detection | Notes |
| --- | --- | --- |
| **Fire Hive Key Signer** | `window.fireHiveSigner` / `window.fire_hive_signer` | 130-char lowercase-hex `requestSignBuffer` challenge enforced; `requestBroadcast` + sign-only `requestSignTx` → RPC broadcast |
| Hive Keychain | `window.hive_keychain` | Keychain wire contract |
| Peak Vault | `window.peakvault` | |
| Hive Wallet (UWP) | `window.hive` | |
| HiveAuth Mobile | relay `wss://hive-auth.arcange.eu` | lazy-loaded chunk; QR rendered as Trusted-Types-safe `<rect>` SVG |
| Custom | `window.Hivequs.registerSigner(adapter)` | programmatic registration |

## Anchor sync CLI

```bash
export HIVEQUS_POSTING_KEY="5K..."   # Posting WIF only; Active/Owner => exit 2
npx hivequs-sync init-container --author myblog --site https://example.com --community hive-123456 --shard 2026
npx hivequs-sync sync --author myblog --container hivequs-container-2026 --source ./public/sitemap.xml --dry-run
```

## Hard security invariants

- Zero `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `document.write` /
  `dangerouslySetInnerHTML` / `eval` / `new Function` (ESLint-enforced).
- Strict-CSP + `require-trusted-types-for 'script'; trusted-types 'none'`
  verified in Playwright across Chromium and Firefox. (WebKit is not in the
  automated harness — it needs host system libraries; run it locally with
  `sudo npx playwright install-deps webkit` if you want it.)
- Markdown compiles to allowlisted Preact VNodes; `javascript:`/`data:`/`vbscript:`
  links blocked; comment images render as link chips (never `<img>`).
- RPC: `credentials: "omit"`, `referrerPolicy: "no-referrer"`; no third-party CDNs,
  analytics, or OAuth relays (no HiveSigner).
- No private keys or HiveAuth AES keys ever persisted to storage.
