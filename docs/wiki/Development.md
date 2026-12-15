# Development

## Commands

```bash
npm install
npm run typecheck   # tsc strict + exactOptionalPropertyTypes
npm run lint        # eslint strictTypeChecked, DOM sinks hard-banned
npm test            # vitest unit suites
npm run build       # dist/ + sri-hashes.json + 30 KB gzip budget gate
npm run test:e2e    # strict-CSP + Trusted-Types harness (Chromium/Firefox/WebKit)
```

## Layout

- `src/shared/` — canonical URL/permlink derivation, escape helpers, types
- `src/rpc/` — zero-dep JSON-RPC 2.0 client (timeout, failover, sessionStorage hint)
- `src/core/` — config resolution, markdown→VNode compiler, comment tree builder
- `src/auth/` — operation builders, runtime Posting-only firewall, signer adapters, HiveAuth
- `src/ui/` — Preact components inside `<hive-qus>` Shadow DOM
- `src/count.ts` — badge hydration
- `cli/` — hivequs-sync
- `scripts/build.ts` — ESM + IIFE builds, SRI manifest, size budget
- `test/unit`, `test/e2e` — vitest suites, strict-CSP Playwright harness

## Rules

- No DOM sinks (ESLint error), no `dangerouslySetInnerHTML`.
- All untrusted Markdown/URLs go through the allowlist compiler / `sanitizeHttpUrl`.
- Titles interpolated into on-chain bodies must pass `escapeMarkdownLinkLabel` (`src/shared/markdownEscape.ts`).
- Unit + e2e gates must pass before any tag.
