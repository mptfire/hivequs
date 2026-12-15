# Staging Deployment

Deploy `dist/hivequs.iife.js` + demo pages to any static origin with the production CSP.

## Checklist

1. Build: `npm run build` → `dist/` + `dist/sri-hashes.json`.
2. Serve the files same-origin (Caddy example):

```caddyfile
staging.example.com {
  root * /srv/hivequs-staging
  file_server
  encode zstd gzip
  header {
    Referrer-Policy "no-referrer"
    X-Content-Type-Options "nosniff"
    Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; connect-src https://api.hive.blog https://api.deathwing.me https://techcoderx.com wss://hive-auth.arcange.eu; img-src 'self'; frame-src 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types 'none'"
  }
}
```

3. Pin the IIFE with `integrity="sha384-…"` from `dist/sri-hashes.json`.
4. Test pages: one Mode A page, one pre-anchored Mode B page, one **uninitialized** Mode B page (owner "Initialize Thread" flow), one index page with [Count-Badges](Count-Badges.md).
5. Browser checks: zero `securitypolicyviolation` events, zero console errors, `sessionStorage` contains identity-only session, RPC traffic only to the whitelisted nodes.

**Tip:** use TLS where you can. Reading works on plain HTTP since v1.0.1 (permlink hashing falls back to an in-bundle SHA-256 when `crypto.subtle` is unavailable), but **HiveAuth mobile login requires a secure context** — it refuses to start on plain HTTP with a clear error.
