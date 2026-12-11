# Security Policy

## Supported versions

Security fixes are applied to the latest `main` branch and published in the
most recent release tag. Older tags are not supported.

## Reporting a vulnerability

Please do **not** open a public issue for security reports.

- Preferred: **GitHub Private Vulnerability Reporting** on the public
  repository (Security tab → "Report a vulnerability"). This is the only
  supported channel — keep it enabled in the repository settings.

Include a description, reproduction steps, affected version/commit, and any
proof-of-concept. You will receive an acknowledgment within 5 business days.

## Scope

High-value targets in this codebase:

- `src/auth/*` — signer adapters, Posting-only operation firewall, HiveAuth
  relay protocol, QR rendering.
- `src/core/markdown.ts` — untrusted-markdown → VNode compiler.
- `src/rpc/client.ts` — JSON-RPC transport.
- `cli/hivequs-sync.ts` — posting-key handling (env `HIVEQUS_POSTING_KEY`).

Out of scope: the hosting site's own CSP/header configuration (see
`docs/DEPLOYMENT.md` for the recommended strict-CSP snippet), and the Hive
chain/Hivemind nodes themselves.

## Hard security invariants

Hivequs never requests, stores, or transmits Active/Owner keys. The type-level
operation union plus the runtime `assertPostingOnlyOperations` firewall must
always admit only `comment`, `comment_options`, `vote`, and
`custom_json(id:"community")` with empty `required_auths`. Markdown output is
always compiled to allowlisted Preact VNodes — no `innerHTML`-family sink,
enforced by ESLint and the CSP/Trusted-Types e2e harness.

## Verification commands

```bash
npm ci
npm run typecheck && npm run lint && npm test
gitleaks detect --source . --redact --config .gitleaks.toml
```
