# Hivequs

Zero-backend, drop-in Hive blockchain comments for any website. One self-hosted `<script>` tag — no server, no database, no trackers.

**Status:** v1.1.2 · MIT

## Documentation pages

- [Embedding](Embedding.md) — drop-in script tag, SRI, Mode A vs Mode B
- [Configuration-Reference](Configuration-Reference.md) — every attribute, defaults, precedence
- [Signers](Signers.md) — Fire Hive Key Signer, Keychain, Peak Vault, UWP, HiveAuth
- [hivequs-sync-CLI](hivequs-sync-CLI.md) — container init, sitemap anchoring, CI usage, exit codes
- [Community-Use-Cases](Community-Use-Cases.md) — the three deployment modes (plain, community, cross-post)
- [Count-Badges](Count-Badges.md) — `[data-hivequs-count]` index-page counters
- [Security-and-Privacy](Security-and-Privacy.md) — invariants, CSP, storage, outbound traffic
- [Staging-Deployment](Staging-Deployment.md) — deploy the widget to your own staging origin
- [Development](Development.md) — build, test gates, repo layout
- [Release-Process](Release-Process.md) — how a public release is cut

## Quick start

```html
<script
  src="/assets/hivequs.iife.js"
  data-hivequs
  data-author="myblog"
  data-container-permlink="hivequs-container-2026"
  data-avatars="initials"
></script>
```

Threads are anchored under **your own Hive account** as level-1 comments on a yearly container post — permanent ownership, native moderation, no server.
