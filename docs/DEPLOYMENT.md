# Hivequs Deployment & Security Guide

## 1. Drop-In Static HTML / Hugo / Astro

Self-host `dist/hivequs.iife.js` under your own origin with the SHA-384 integrity hash from `dist/sri-hashes.json`:

```html
<script
  src="/assets/hivequs.iife.js"
  integrity="sha384-REPLACE_FROM_SRI_MANIFEST"
  crossorigin="anonymous"
  data-hivequs
  data-author="myblog"
  data-container-permlink="hivequs-container-2026"
  data-community="hive-123456"
  data-avatars="initials"
  data-enable-votes="true"
></script>
```

### Index Page Comment Counts

Add `[data-hivequs-count]` elements anywhere on archive/index pages:

```html
<span
  data-hivequs-count
  data-author="myblog"
  data-url="https://example.com/posts/my-article"
>0 comments</span>
```

## 2. Caddy Strict CSP Header Snippet

Zero third-party scripts, zero frames, zero inline styles:

```caddyfile
header {
  Referrer-Policy "no-referrer"
  # Use img-src 'self' with data-avatars="initials" (add https://images.hive.blog for avatars="hive")
  # Add wss://hive-auth.arcange.eu to connect-src only if enabling HiveAuth mobile login
  Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; connect-src https://api.hive.blog https://api.deathwing.me https://techcoderx.com wss://hive-auth.arcange.eu; img-src 'self' https://images.hive.blog; frame-src 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types 'none';"
}
```

## 3. Nginx Strict CSP Header Snippet

```nginx
add_header Referrer-Policy "no-referrer" always;
add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; connect-src https://api.hive.blog https://api.deathwing.me https://techcoderx.com wss://hive-auth.arcange.eu; img-src 'self' https://images.hive.blog; frame-src 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types 'none';" always;
```

## 4. Custom Fire Hive Key Signer Registration

If your site loads Fire Hive Key Signer as a module rather than attaching `window.fireHiveSigner`, register it directly:

```js
window.Hivequs.registerSigner({
  id: "fire-hive",
  label: "Fire Hive Key Signer",
  isAvailable: () => true,
  connect: async (username) => { /* return AuthSession with 130-char hex sig */ },
  broadcastPosting: async (username, operations) => { /* return { txId, provider: "fire-hive" } */ },
});
```

## 5. CI Anchor Sync (`hivequs-sync`)

```bash
export HIVEQUS_POSTING_KEY="5K..." # Posting WIF only (Active/Owner aborts with exit code 2)

# One-time yearly container creation (0.000 HBD payout)
npx hivequs-sync init-container \
  --author myblog \
  --site https://example.com \
  --community hive-123456 \
  --shard 2026

# Run after static site build (add --dry-run first to inspect diff)
npx hivequs-sync sync \
  --author myblog \
  --container hivequs-container-2026 \
  --source ./public/sitemap.xml \
  --community hive-123456 \
  --auto-rotate
```

## Anchor initialization at deploy time

Anchor every page **immediately after deploy** so visitors never see an
uninitialized thread. The CLI diff is idempotent — already-anchored URLs are
skipped, new ones are broadcast at Hive's 3-second pacing:

```bash
export HIVEQUS_AUTHOR="myblog"
export HIVEQUS_POSTING_KEY="$POSTING_WIF"   # from your CI secret store

npm run deploy:sync -- ./public/sitemap.xml hivequs-container-2026
```

Wire it as the last step of your site's deploy pipeline (after the static
files are uploaded). Keep the sitemap in sync with your published URLs;
new pages are anchored automatically on the next deploy.

## Publishing a public release

Never push private history. `scripts/public-export.sh` builds a fresh
single-commit repository (excludes `.git`, `node_modules`, `dist`, `.env*`),
refuses to continue if private references or gitleaks findings are present,
then optionally pushes + tags `v1.0.0`:

```bash
npm run export:public -- /tmp/hivequs-public
# review /tmp/hivequs-public, then:
npm run export:public -- /tmp/hivequs-public git@github.com:mptfire/hivequs.git
```
