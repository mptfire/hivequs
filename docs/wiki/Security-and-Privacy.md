# Security & Privacy

## Hard invariants (ESLint-enforced + tested)

- **Zero DOM sinks:** no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `dangerouslySetInnerHTML`, `eval`, `new Function` anywhere in `src/`.
- **Markdown → VNodes:** untrusted comment Markdown compiles into an allowlisted Preact element set in linear time (all delimiter scans capped). Raw HTML renders as inert text; `javascript:`/`data:`/`vbscript:` links are stripped; comment images become link chips (no IP-leaking `<img>`).
- **Strict CSP verified in real browsers:** `default-src 'none'; script-src 'self'; style-src 'self'; frame-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'` — zero violations in Chromium + Firefox E2E.
- **Posting-only boundary:** the operation union admits only `comment`, `comment_options`, `vote`, `community` `custom_json`; a runtime firewall re-checks before every broadcast.
- **No key material in storage:** `sessionStorage` holds `{ username, provider, expiresAt }` only — never private keys, HiveAuth AES keys, or signed challenges.

## Outbound network (complete list)

| Destination | When | What |
| --- | --- | --- |
| api.hive.blog / api.deathwing.me / techcoderx.com (owner-overridable) | reads + broadcasts | JSON-RPC; `credentials:"omit"`, `referrerPolicy:"no-referrer"` |
| wss://hive-auth.arcange.eu | only if HiveAuth chosen | E2E-encrypted payloads (relay never sees keys) |
| images.hive.blog | only `avatars="hive"` | avatar GET, no-referrer |
| peakd.com | links only | navigation |

No analytics, no cookies, no localStorage, no third-party scripts, no CDNs.

## Reporting

See `SECURITY.md` in the repository for the disclosure process.
