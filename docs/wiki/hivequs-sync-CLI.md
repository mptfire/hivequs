# hivequs-sync CLI

Node CLI built on `@hiveio/wax` + `@hiveio/beekeeper` (ephemeral in-memory wallet). Reads the Posting WIF **only** from `HIVEQUS_POSTING_KEY`; derives the public key on-chain and **aborts with exit code 2** if it matches an Active or Owner authority.

## Commands

```bash
# One-time yearly container (0.000 HBD payout enforced by default)
npx hivequs-sync init-container \
  --author myblog --site https://example.com \
  --community hive-123456 --shard 2026

# Diff canonical URLs against the chain and anchor missing ones (3.5 s pacing)
npx hivequs-sync sync \
  --author myblog --container hivequs-container-2026 \
  --source ./public/sitemap.xml --auto-rotate

# Preview without broadcasting
npx hivequs-sync sync ... --dry-run
```

## Sources

XML sitemaps (`<loc>`), RSS `<item>`, Atom `<entry>`, or a JSON manifest (`[{ "url", "title" }]`). Feed titles are markdown-escaped and clamped before being embedded in anchor bodies.

## Safety features

- RC pre-flight with mana **regeneration** (432,000 s full-recharge math) — exit 3 if below threshold
- 3.5 s minimum pacing between comment broadcasts (Hive 3 s cooldown)
- Container rotation at 500 anchors (`--auto-rotate`)
- Deterministic not-found short-circuit vs transient-node failover
- Selective failover: `-32602`/`-32600`/not-found aborts; `-32603` tries the next node

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success (or dry-run diff printed) |
| 1 | General error (missing flags, unknown container, RPC total failure) |
| 2 | **Security abort** — supplied key is an Active/Owner authority |
| 3 | RC below `--min-rc-percent` |
