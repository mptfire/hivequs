# Contributing to Hivequs

Thanks for your interest. Hivequs is a security-sensitive, zero-backend
widget: every dependency, sink, and outbound request is deliberate. Please
read this file before opening a pull request.

## Reporting security issues

**Do not open a public issue for security reports.** Use
[GitHub Private Vulnerability Reporting](https://github.com/mptfire/hivequs/security/advisories/new).
Scope of interest: `src/auth/*` (wallet/signer surface), `src/core/markdown.ts`
(markdown → VNode compiler), `src/rpc/client.ts` (outbound requests),
`cli/hivequs-sync.ts` (key handling). See [SECURITY.md](SECURITY.md) for the
hard invariants (Posting-only firewall, no DOM string-HTML sinks, no key
persistence).

## Local checks (all mandatory before every push)

```bash
npm run typecheck   # tsc --noEmit (strict + exactOptionalPropertyTypes)
npm run lint        # eslint strictTypeChecked; DOM sinks hard-banned
npm test            # vitest unit suites
npm run build       # 30 KB IIFE gzip budget + CLI + .d.ts emit
npm run test:e2e    # strict CSP + Trusted Types harness (see README for browsers)
npx gitleaks detect --source . --redact --config .gitleaks.toml
```

CI runs the same gates plus a full-history secret scan. A PR that fails any
gate will not be merged.

## Ground rules

- **Zero bundle slop:** the IIFE has a hard 30 KB gzip budget. No new runtime
  dependencies (runtime deps are `preact` only); dev-dependency additions need
  justification.
- **No DOM string-HTML sinks:** `innerHTML`, `outerHTML`,
  `insertAdjacentHTML`, `document.write`, `dangerouslySetInnerHTML`, `eval`,
  `new Function` are banned by lint and by review.
- **Posting authority only:** `comment`, `comment_options`, `vote`, and the
  community `mutePost` custom_json. Active/Owner operations are unrepresentable
  at the type level and rejected at runtime — do not loosen this.
- **No outbound surprises:** new hosts must be added to the default RPC list,
  the CSP examples, and the privacy docs in the same PR.
- **Fail closed:** wallet replies must carry an explicit success flag and a
  non-empty transaction id before anything is treated as posted. Ambiguity is
  an error, never a success.
- Tests pin every security-relevant behavior. A fix without a failing-then-
  passing test is incomplete.

## Commits

Conventional, imperative subject lines (`fix(auth): …`, `feat(ui): …`).
One logical change per commit. The public repo carries squashed release
history; detailed development happens in the maintainer's private repo, so
make each PR self-contained and reviewable.

## Licensing

By contributing you agree your work is released under the repository's
[MIT License](LICENSE).
