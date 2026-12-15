# Configuration Reference

Precedence: `<hive-qus>` element attributes → `<script data-hivequs>` `data-*` attributes → `<meta name="hivequs:*">` → defaults.

| Attribute | Type | Default | Description |
| --- | --- | --- | --- |
| `author` | string (required) | — | Site owner's Hive account (also the mute observer) |
| `permlink` | string | `""` | Mode A: explicit anchor/post permlink |
| `container-permlink` | string | `""` | Mode B: container the owner "Initialize Thread" anchors into |
| `canonical-url` | string | auto | Overrides canonical URL detection (og:url → link[rel=canonical] → location) |
| `community` | string | `""` | Hive community (`hive-xxxxxx`) enabling owner `mutePost` |
| `rpc` | CSV | api.hive.blog, api.deathwing.me, techcoderx.com | Ordered JSON-RPC failover list |
| `avatars` | enum | `hive` | `hive` \| `initials` \| `proxy` |
| `avatar-proxy` | string | `""` | Prefix for proxy avatars (`/avatar/` or https://) |
| `enable-votes` | bool | `false` | Posting-key upvote button |
| `min-rep` | number | `25` | Collapse comments below this reputation |
| `sort` | enum | `oldest` | `oldest` \| `newest` \| `votes` |
| `theme` | enum | `auto` | `auto` \| `light` \| `dark` |
| `lazy` | enum | `visible` | `immediate` \| `visible` \| `click` |
| `permlink-prefix` | string | `hq` | Deterministic permlink prefix |
| `allow-http-canonical` | bool | `false` | Keep http:// in canonical URLs (local dev only) |
| `has-host` | string | `wss://hive-auth.arcange.eu` | HiveAuth relay |
| `signup-url` | string | `""` | Opt-in "Create an account" link shown in the sign-in modal. **HTTPS only** (`http://` accepted solely for `localhost`/`127.0.0.1` dev); omitted or invalid renders nothing |

## CSS custom properties

`--hq-bg`, `--hq-surface`, `--hq-fg`, `--hq-muted`, `--hq-accent`, `--hq-border`, `--hq-danger`, `--hq-warn-bg`, `--hq-warn-fg`, `--hq-font`, `--hq-mono`, `--hq-radius` — set on `:host`, themeable from the host page.

## Programmatic API

`window.Hivequs.registerSigner(adapter)` — register a custom signer (see [Signers](Signers.md)).
