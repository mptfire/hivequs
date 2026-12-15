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

## Documentation & links

- **Live demo:** <https://hivequs.ohbilly.de/>
- **Releases** (prebuilt `hivequs.iife.js` + `sri-hashes.json`): <https://github.com/mptfire/hivequs/releases>
- **Nostr/ngit mirror:** `nostr://npub1zsyt45zfh2u28zuhvp66lljp8s6jrwlw7ckvfn34255e7jt37t9qx0xwsm/relay.ngit.dev/hivequs`
- [Deploy with AI](docs/DEPLOY-WITH-AI.md) — 5-step human quickstart + machine-readable agent contract
- [Deployment guide](docs/DEPLOYMENT.md) — strict CSP headers, CI anchor sync
- [Handover notes](docs/HANDOVER.md)
- [Wiki](docs/wiki/README.md) — embedding, configuration, signers, CLI, security, staging
- [Changelog](CHANGELOG.md) · [Security policy](SECURITY.md) · [Contributing](CONTRIBUTING.md)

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

### Deployment modes

| Mode | Bind | Use |
| --- | --- | --- |
| **UC1 — plain (Mode B)** | `data-author` + `data-container-permlink` | Static pages; anchor permlink derived from the canonical URL |
| **UC2 — community** | + `data-community="hive-123456"` | Container lives inside a Hive community; mod team moderates from PeakD/Ecency |
| **UC3 — cross-post (Mode A)** | + `data-permlink="author/permlink"` | Page mirrors an existing on-chain post 1:1 |

### Optional attributes

- `data-signup-url="https://signup.hive.io/…"` — opt-in **"Create an account"**
  link shown in the sign-in modal. HTTPS only (`http://` accepted solely for
  `localhost`/`127.0.0.1` dev); invalid values render nothing.
- `data-avatars="initials|hive|none"`, `data-enable-votes`, `data-min-rep`,
  `data-sort`, `data-theme` — see the [wiki configuration reference](docs/wiki/Configuration-Reference.md).

## Signing (Posting-key only — never Active/Owner)

| Provider | Detection | Notes |
| --- | --- | --- |
| **Fire Hive Key Signer** | `window.fireHiveSigner` / `window.fire_hive_signer`, or the extension's Keychain-compatible shim on `window.hive_keychain` | 130-char lowercase-hex `requestSignBuffer` challenge enforced; refuses raw `broadcast`, so Hivequs falls back automatically to sign-only `requestSignTx` → site RPC broadcast |
| Hive Keychain | `window.hive_keychain` | Keychain wire contract (native extension broadcasts; unaffected by the fallback) |
| Peak Vault | `window.peakvault` | |
| Hive Wallet (UWP) | `window.hive` | |
| HiveAuth Mobile | relay `wss://hive-auth.arcange.eu` | lazy-loaded chunk; QR rendered as Trusted-Types-safe `<rect>` SVG |
| Custom | `window.Hivequs.registerSigner(adapter)` | programmatic registration |

## Anchor sync CLI

```bash
export HIVEQUS_POSTING_KEY="5K..."   # Posting WIF only; Active/Owner => exit 2

# hivequs is NOT published to npm - clone the release tag once:
git clone https://github.com/mptfire/hivequs.git
cd hivequs && git checkout v1.1.2 && npm ci

npm run sync -- init-container --author myblog --site https://example.com --community hive-123456 --shard 2026
npm run sync -- sync --author myblog --container hivequs-container-2026 --source ./public/sitemap.xml --dry-run
```

## Hard security invariants

- Zero `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `document.write` /
  `dangerouslySetInnerHTML` / `eval` / `new Function` (ESLint-enforced).
- Strict-CSP + `require-trusted-types-for 'script'; trusted-types 'none'`
  verified in Playwright. **Chromium + Firefox verified locally;
  Chromium/Firefox/WebKit wired in CI.** (WebKit needs host system libraries —
  locally: `sudo npx playwright install-deps webkit`.)
- Markdown compiles to allowlisted Preact VNodes; `javascript:`/`data:`/`vbscript:`
  links blocked; comment images render as link chips (never `<img>`).
- RPC: `credentials: "omit"`, `referrerPolicy: "no-referrer"`; no third-party CDNs,
  analytics, or OAuth relays (no HiveSigner).
- No private keys or HiveAuth AES keys ever persisted to storage.
