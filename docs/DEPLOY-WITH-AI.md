# Deploying Hivequs — Human Quickstart & AI-Agent Contract

Two ways to use this document: a **5-step human path**, and a **drop-in contract for AI coding agents**. Both produce the same result: a self-hosted Hivequs comment widget with a strict CSP and no third-party code.

---

## For humans — 5 steps

### 1. Get the bundle and serve it from your own origin

Download `hivequs.iife.js` + `sri-hashes.json` from the
[latest GitHub Release](https://github.com/mptfire/hivequs/releases) and place
them in your site's `/assets/` directory.

To build from source instead (also verifies the artifact end-to-end):

```bash
git clone https://github.com/mptfire/hivequs.git
cd hivequs && git checkout v1.1.2 && npm ci
npm run build
grep -A3 '"hivequs.iife.js"' dist/sri-hashes.json   # must match the release hash
```

Copy `dist/hivequs.iife.js` to your site's assets. Never load it from a
third-party CDN — Hivequs ships no outbound CDN code and you should not add one.

### 2. Create your yearly container post (one-time per shard)

```bash
export HIVEQUS_POSTING_KEY="5K..."   # Posting WIF only; Active/Owner aborts with exit code 2

# hivequs is NOT published to npm - clone the release tag once:
git clone https://github.com/mptfire/hivequs.git
cd hivequs && git checkout v1.1.2 && npm ci

npm run sync -- init-container --author myblog --site https://example.com --community hive-123456 --shard 2026
```

This publishes a `0.000 HBD` container post under your account. Optional
`--community hive-xxxxx` puts it inside a Hive community so your mod team can
moderate from PeakD/Ecency. Comments never carry payout by default.

### 3. Embed the script tag in your article layout

```html
<script
  src="/assets/hivequs.iife.js"
  integrity="sha384-<value from sri-hashes.json>"
  crossorigin="anonymous"
  data-hivequs
  data-author="myblog"
  data-container-permlink="hivequs-container-2026"
  data-signup-url="https://signup.hive.io/?ref=myblog"
></script>
```

- `data-signup-url` is optional; it is HTTPS-only (localhost exempt) and renders
  nothing when absent or invalid.
- For a page that mirrors an existing on-chain post, add
  `data-permlink="author/permlink"` (Mode A).

### 4. Add the strict CSP header

Copy the Caddy or Nginx header block from
[docs/DEPLOYMENT.md](DEPLOYMENT.md). Requirements that Hivequs specifically
needs:

```
connect-src 'self' https://api.hive.blog https://api.deathwing.me https://techcoderx.com wss://hive-auth.arcange.eu;
img-src 'self' https://images.hive.blog data:;
require-trusted-types-for 'script';
trusted-types 'none';
```

### 5. Anchor new pages automatically on deploy

Wire `scripts/deploy-sync.sh` into your site's post-deploy hook so every new
URL is pre-anchored before the first visitor arrives:

```bash
HIVEQUS_AUTHOR=myblog HIVEQUS_POSTING_KEY="5K..." \
  bash scripts/deploy-sync.sh ./public/sitemap.xml
```

Container permlink precedence: positional arg 2 → `HIVEQUS_CONTAINER` env var →
`hivequs-container-<UTC year>`. Set `HIVEQUS_CONTAINER` in CI so deploys that
span the Dec 31 → Jan 1 UTC rollover keep writing to the intended shard.

---

## For AI coding agents — integration contract

Give your agent this block verbatim. It is the complete, closed-world spec.

### (a) Artifact + integrity verification (mandatory first step)

```bash
curl -sSLO https://github.com/mptfire/hivequs/releases/download/v1.1.2/hivequs.iife.js
curl -sSLO https://github.com/mptfire/hivequs/releases/download/v1.1.2/sri-hashes.json
# The SHA-384 in sri-hashes.json must match the served bytes:
node -e "const{createHash}=require('crypto');const fs=require('fs');console.log('sha384-'+createHash('sha384').update(fs.readFileSync('hivequs.iife.js')).digest('base64'))"
```

Reference hash for `v1.1.2` (see `CHANGELOG.md` for all releases):
`sha384-+Ccv662ZdYZGbe10i0JQLaTMJebWL/592dGQm5cupIBlRUu7RPyf8bC8v5ZFVzlg` (v1.1.1).
Recompute the `v1.1.2` value from the downloaded asset; never hardcode a hash
without verifying the bytes.

### (b) Deployment modes

1. **UC1 plain** — `data-author` + `data-container-permlink`; anchor permlinks
   derive from canonical URLs (`hq-<slug>-<sha256_8>`).
2. **UC2 community** — UC1 plus `data-community="hive-xxxxx"`; the container
   post lives inside the community; moderation via Hivemind `mutePost`.
3. **UC3 cross-post (Mode A)** — `data-author` + `data-permlink="author/permlink"`
   binds the page to an existing on-chain post.

### (c) Required CSP directives

```
script-src 'self';                      # the widget is self-hosted; no CDN
connect-src 'self' https://api.hive.blog https://api.deathwing.me https://techcoderx.com wss://hive-auth.arcange.eu;
img-src 'self' https://images.hive.blog data:;
require-trusted-types-for 'script';
trusted-types 'none';
```

`trusted-types 'none'` is intentional: the widget performs zero DOM string-HTML
sinks (ESLint-enforced), so any Trusted Types violation means the embed is
broken or tampered.

### (d) Strict prohibitions

- **Never** embed a WIF, active key, memo key, or HiveAuth AES key in client
  code, HTML, or git. The only key material is `HIVEQUS_POSTING_KEY` in the
  server-side CLI environment.
- **Never** weaken the CSP: no `'unsafe-inline'`, no `unsafe-eval`, no
  wildcard `script-src`, no third-party script origins.
- **Never** hardcode third-party CDNs. The bundle is self-hosted; RPC endpoints
  are the three in the default config plus the HiveAuth relay.
- **Never** mutate the widget's permlink derivation (`src/shared/canonical.ts`)
  client-side; anchors must match what `hivequs-sync` computes.

### (e) Post-integration verification

```bash
# 1. CSP headers present:
curl -sI https://your-site.example/article | grep -i content-security-policy
# 2. Widget boots with zero console errors / zero CSP violations:
npx playwright install chromium
#   then run a page load and assert: no 'securitypolicyviolation' events,
#   no pageerror, the <hive-qus> shadow root renders the composer/sign-in UI.
```

A passing integration = script loads with a matching SRI hash, the widget
renders, the console is clean, and outbound requests go **only** to the CSP-
allowlisted Hive endpoints.
