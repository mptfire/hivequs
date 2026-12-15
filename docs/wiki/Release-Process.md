# Release Process

1. All gates green: `typecheck`, `lint`, `test`, `build`, `test:e2e`, `npm audit` 0.
2. Manual QA on a staging origin: sign-in + reply + cancel/reject for every
   signer (Keychain, Fire Hive Login shim, Peak Vault, HiveAuth), zero console
   errors, zero `securitypolicyviolation` events.
3. Pre-publication security audit: fresh clone, `gitleaks` over the tree and
   full history, adversarial fuzz suites (`xss.test.ts`, markdown-escape,
   signup-url) green, outbound-URL diff vs the previous release empty.
4. **Public export via `bash scripts/public-export.sh`** — squashed single-commit
   history on first export, incremental fast-forward commits afterwards. Never
   push development history directly; the public repo carries no internal docs.
5. `package.json`: bump version; `repository`/`homepage` point at the public
   GitHub repo.
6. Tag `vX.Y.Z` (annotated), publish the GitHub Release with
   `dist/hivequs.iife.js` + `dist/sri-hashes.json`, re-hash the published asset
   to confirm a byte-for-byte match, update `CHANGELOG.md`.
7. Redeploy staging, verify the served hash matches, then publish announcements.

## Versioning

- Semver: patch = security/hygiene fixes, minor = features, major = breaking
  embed changes.
- Public tags exist only on the public repo; the maintainer's private repo
  mirrors the same version numbers at its own commits.
