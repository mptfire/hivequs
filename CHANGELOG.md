# Changelog

All notable changes to Hivequs. Bundle hashes are SHA-384 over
`dist/hivequs.iife.js` as published in each GitHub Release.

## [1.1.2] — 2026-12-15

### Fixed
- **Fire Hive Login broadcasting:** the extension's Keychain-compatible shim
  refuses raw `broadcast` requests, so posting rejected with `Fire Hive Login
  does not support "broadcast".` Hivequs now falls back automatically to
  sign-only `requestSignTx` (wallet signs, site broadcasts via its own RPC,
  non-empty transaction id still required). User denials and RPC failures
  surface unchanged instead of triggering a re-prompt loop.
- Wallet "does not support" errors translate to a clear message pointing at
  broadcast-capable signers.

### Added
- HTTPS-only `data-signup-url`: plain `http://` is rejected except for
  `localhost` / `127.0.0.1` development origins.
- Sign-in modal accessibility: `Escape` and backdrop-click close, focus
  restoration to the trigger, `aria-live="polite"` on inline errors.
- `HIVEQUS_CONTAINER` override in `deploy-sync.sh` (positional arg 2 wins)
  so CI deploys survive the Dec 31 → Jan 1 UTC shard rollover.
- Playwright E2E job in GitHub Actions CI (Chromium + Firefox + WebKit on
  `ubuntu-latest`).
- `docs/DEPLOY-WITH-AI.md` (human quickstart + AI-agent integration contract),
  `CHANGELOG.md`, `CONTRIBUTING.md`, issue/PR templates.

### Changed
- All CLI documentation uses the clone-tag path (`git clone … && git checkout
  v1.1.2 && npm ci && npm run sync -- …`); `hivequs` is intentionally not
  published to npm.
- Dead `export:public` npm script removed; `demo/index.html` forwards
  `has-host` and `signup-url` params.

## [1.1.1] — 2026-12-15

### Security
- URL userinfo rejected: comment links, image chips and `data-signup-url` can
  no longer carry `user:pass@`/`trusted-host@` credentials (phishing vector:
  `[PeakD](https://peakd.com@evil.example/x)`). HiveAuth relay URLs too.
- Bidi/C0 control characters stripped from generated anchor titles and URLs
  (U+202A–202E, U+2066–2069, U+200E/F, U+061C, C0/DEL); non-ASCII whitespace
  UTF-8 percent-encoded (NBSP → `%C2%A0`).

### Fixed
- Transaction-confirmation parity: HiveAuth `sign_ack` and signed-broadcast
  fallbacks require a non-empty transaction id; primitive wallet replies
  (`null`, `false`) are rejected instead of counted as success.
- Count badges call `condenser_api.get_content` with positional parameters,
  matching the documented API contract.

### Changed
- Internal ops docs excluded from the public export; docs drift fixed
  (browser support wording, wiki status, staging TLS guidance).

`sha384-+Ccv662ZdYZGbe10i0JQLaTMJebWL/592dGQm5cupIBlRUu7RPyf8bC8v5ZFVzlg`
· 79,795 B raw · 27,964 B gzip

## [1.1.0] — 2026-12-11

- Wallet confirmation parity (`success === true` + non-empty tx id required),
  failure-path suites, minimum reputation clamp, RPC scheme validation,
  rand8 permlink collision guard, non-owner initialization hint,
  markdown URL escaping, optional `data-signup-url`.

`sha384-F4OhHSeg47yewqLuMcQB3fFEruvuS1mM3oMOfz2nr0tgh1mESY8Gh9gHfb7owwku`
· 79,521 B raw · 27,817 B gzip

## [1.0.1] — 2026-12-10

- Insecure-context fallback: permlink hashing uses an in-bundle SHA-256 when
  `crypto.subtle` is unavailable (plain-HTTP LAN origins); HiveAuth refuses
  plain HTTP with a clear error instead of crashing.

`sha384-KQi0ogxSFVNjL9GaIPXe1TmFqU5GnaHoP6Vf+uDRHFe78Zhf+AvjoMtToWy7rZTp`
· 78,023 B raw · 27,422 B gzip

## [1.0.0] — 2026-12-10

- Initial public release: zero-backend Hive comment widget (Web Component +
  `hivequs-sync` CLI), Posting-key-only firewall, strict CSP/Trusted Types,
  deterministic canonical-URL anchoring, yearly sharded containers.

`sha384-0TEx/8Fa5fTfqAl5DKmRbM17Ga4dgdDdnnVD6PCMAxlD9L2lA0PmYlrMzkPgxcjc`
· 75,937 B raw · 26,206 B gzip

[1.1.2]: https://github.com/mptfire/hivequs/releases/tag/v1.1.2
[1.1.1]: https://github.com/mptfire/hivequs/releases/tag/v1.1.1
[1.1.0]: https://github.com/mptfire/hivequs/releases/tag/v1.1.0
[1.0.1]: https://github.com/mptfire/hivequs/releases/tag/v1.0.1
[1.0.0]: https://github.com/mptfire/hivequs/releases/tag/v1.0.0
