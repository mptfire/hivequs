# Release Process

1. All gates green: `typecheck`, `lint`, `test`, `build`, `test:e2e`, `npm audit` 0.
2. Tag `vX.Y.Z-rc.N` on the private repo; owner manual QA on a staging origin.
3. Pre-publication security audit (fresh clone; gitleaks/trufflehog/semgrep/osv-scanner/SBOM; git-history phases) — GO verdict required.
4. **Public export from a fresh single-commit squashed repo** (never push private history directly).
5. `package.json`: bump version, set public `repository`/`homepage` URLs.
6. Publish docs (DEPLOYMENT.md) + announcement with the launch graphics.
7. Record the release in the project registry (`publication: released`, destinations, tag).

## Versioning

- `v1.0.0-rc.1` = private release candidate.
- Public `v1.0.0` requires steps 1–6 complete and an explicit owner decision.
