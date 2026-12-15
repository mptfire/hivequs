# Status — pick up here

**Last updated:** 2026-12-12 · **Private `main`:** `main` (see `git log -1`) · **Public release:** v1.0.1 @ `68740ab`

## Where things stand

Hivequs is **released**. Public repo: https://github.com/mptfire/hivequs (tags
`v1.0.0`, `v1.0.1`; CI green; release assets attached and hash-verified). Also
mirrored to nostr/GRASP via ngit (clone-back verified).

| Artifact | State |
| --- | --- |
| Widget bundle | `sha384-KQi0ogxSFVNjL9GaIPXe1TmFqU5GnaHoP6Vf+uDRHFe78Zhf+AvjoMtToWy7rZTp`, 27,422 B gzip (budget 30,720) |
| Tests | 107/107 unit (10 files); e2e Chromium 3/3 + Firefox 3/3 (WebKit = host libs) |
| Security gates | `npm audit` 0 · `gitleaks --config .gitleaks.toml` 0 leaks · 0 DOM sinks in `src/` |
| Staging / demo | https://hivequs.ohbilly.de/ — **permanent** (linked from the on-chain launch post) |
| On-chain | container `@mypathtofire2/hivequs-container-2026` + 2 anchors, `0.000 HBD` |

## The two-repo rule (do not break)

- **This Gitea repo is private and holds the full history.** Early commits
  contain private infrastructure references. It must **never** be pushed, mirrored
  or federated to a public remote. `gitea_role: working`, `mirror: false`.
- **Public output comes only from `scripts/public-export.sh`**, which builds a
  squashed, guarded tree in a separate directory. A `pre-push` hook in this
  checkout blocks any non-Gitea remote (`ALLOW_PUBLIC_PUSH=1` to override
  deliberately).
- The tag `v1.0.0-rc.1` on this repo points at `a117df6` (contains those refs) —
  keep it private; it exists for the audit trail only.
- Branch `public-release` on Gitea is the public squash, not private history.

## To cut the next release (v1.0.2 / v1.1.0)

1. Land changes on private `main`; run `typecheck`, `lint`, `test`, `build`,
   `test:e2e`, `gitleaks detect --config .gitleaks.toml`.
2. Bump `package.json` `version` (the exporter derives the tag from it).
3. `scripts/public-export.sh /tmp/hivequs-public` — incremental mode appends a
   fast-forward child onto the existing public history (never a new root).
4. Push `main` **and** the tag to **both** mirrors: GitHub (`github` remote) and
   GRASP (`origin` = `nostr://…` after `ngit init`). See the header of
   `scripts/public-export.sh`.
5. New GitHub Release with `dist/hivequs.iife.js` + `dist/sri-hashes.json`; re-hash
   the downloaded asset against `dist/sri-hashes.json`. Leave prior releases intact.
6. Redeploy staging; update the launch-post claims.

## Full review 2026-12-12 — `docs/REVIEW-2026-12-12.md`

Verdict **GO-AFTER-FIXES** (published v1.0.1 is sound). Three reproduced defects to fix in v1.1.0, all small:

| ID | Fix |
| --- | --- |
| **S-1** Medium | `providers.ts:91` — a wallet reply without `success:false` but with `error` resolves as success → optimistic comment shows a rejected post as published. Require `success === true` **and** non-empty tx id. |
| **C-1** Low | `config.ts` — clamp `min-rep` to `[0, 100]` (negative silently disables moderation). |
| **C-2** Low | `config.ts` — validate `rpc` schemes at parse time (`rpc://` currently passes through). |
| **T-1** process | No test exercises any wallet failure path — add a failure suite per adapter (why S-1 survived). |

## v1.1.0 — IMPLEMENTED (this branch, awaiting senior review)

All eight approved items landed on private `main` (base `dae9345`):

| Item | Status |
| --- | --- |
| **S-1** Medium | `providers.ts` — strict confirmation: `success !== true` **or** empty tx id rejects (choke point in `invokeHybridWalletCall` + `broadcastPosting`). 8 failure-path tests pin every shape. |
| **T-1** Medium | failure-path suite: `signer-failures.test.ts` (13 cases: success:false, error-no-success, missing/empty txId, sync throw, promise reject, signBuffer failure, bare-string ack contract, Fire shim) + HiveAuth nack/timeout/malformed + **App integration test** (rejected broadcast → no optimistic insert, composer intact, no cooldown, error surfaced). |
| **C-1** Low | `min-rep` clamped to `[0, 100]`; NaN/Infinity → default 25. Tests: -9999→0, -1→0, 150→100, NaN→25, Infinity→25. |
| **C-2** Low | `sanitizeEndpoints` exported from `rpc/client.ts` and reused in `resolveWidgetConfig` — `rpc://bad` filtered at parse time. Tests for mixed/invalid lists. |
| **M-2** Low | `randomBase36(4)` → `(8)` (36⁸ ≈ 2.8×10¹² combos). Permlink regex updated. |
| **1.6 hint** | non-owner hint on uninitialized pages: `Only @<author> can initialize this thread.` App integration test covers signed-out/non-owner/owner. |
| **O-4** Low | `escapeMarkdownUrl` percent-encodes `()` `[]` `<>` spaces in anchor-body link destinations; canonicalizeUrl and permlink derivation untouched. |
| **PATCH-OPT-003** | opt-in `data-signup-url` in AuthModal (sanitizeSignupUrl: https/http only, `//`/`javascript:`/`data:`/NUL rejected → render nothing). |

**Deferred:** visitor-init → `v1.2.0` (trust-boundary change). Markdown tables → `v1.1.1+`.
**Gates on `main` @ HEAD:** typecheck 0 · lint 0 · **118/118 unit (11 files)** · build 0 (IIFE `sha384-R//pLCB…`, 27,752 B gzip, margin 2,968 B) · e2e Chromium 3/3 + Firefox 3/3 · `npm audit` 0 · gitleaks 0 leaks · export self-test clean.

**Deferred to v1.2.0:** visitor-init anchors (trust-boundary change; needs its own audit pass).

## Open items

**Owner (non-code):**
- Upload the three launch graphics and publish the Hive post (draft corrected to
  v1.0.1 claims; graphics regenerated at `27.4 KB Gzip` / `v1.0.1`).
- Optional: `sudo npx playwright install-deps webkit` → e2e 9/9.
- Wiki: 11 pages are written locally but this Gitea needs a one-time UI wiki init
  before they can be pushed.

**Code (v1.1.0 queue, needs senior go):**
- **S-1 / C-1 / C-2 / T-1** from the 2026-12-12 review (above) — do these first.
- `PATCH-OPT-003` — opt-in `data-signup-url` in `AuthModal` (~20 lines, +120 B).
- **M-2** reply-permlink collision: widen `randomBase36(4)` → 8 chars.
- Non-owner hint on uninitialized pages ("Only @<author> can initialize this thread").
- Visitor-init anchors (design + squat-risk analysis in the design review doc).
- O-4 anchor-body URL escaping for third-party front-ends; O-5 deploy-sync
  shard inference; markdown table support.

## Known notes (documented, no action)

- `bridge.get_post_header` omits `children` on real hivemind nodes — CLI and badges
  fall back to `condenser_api.get_content`.
- Insecure contexts (plain HTTP) lack `crypto.subtle`; permlink derivation uses an
  in-bundle FIPS 180-4 SHA-256 fallback (byte-identical, NIST-vector tested).
  HiveAuth requires HTTPS and now says so.
- HiveAuth `auth_key` in the QR deep link is per the HAS protocol (session E2E key).
- Canonical URLs of anchored pages are public on-chain by design.

## Key files

**Documentation set:** `docs/wiki/` (11 pages) — start at `docs/wiki/README.md`:
Embedding · Configuration-Reference · Signers · hivequs-sync-CLI · Count-Badges ·
Security-and-Privacy · Staging-Deployment · Development · Release-Process ·
Community-Use-Cases (plain / community-moderated / + articles).
*(The Gitea wiki itself is not initialized — this instance requires a one-time
"create first page" click in the UI; until then the same pages live in-repo.)*

`docs/DEPLOYMENT.md` (integration, CSP, deploy-time anchoring, public export) ·
`docs/HANDOVER.md` (architecture) · `SECURITY.md` (PVR only) ·
`scripts/deploy-sync.sh` · `scripts/public-export.sh` · `.gitleaks.toml`
