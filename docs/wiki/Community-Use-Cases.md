# Community Use Cases

> Three deployment shapes: **plain Hive comments**, **community-moderated comments**, and **comments + articles in the community**. The widget code is identical in all three — only the container's parent and the `data-*` attributes change.

Three deployment patterns, from zero-configuration to full community integration, plus a list of other layouts. All share the same widget — the difference is **where the container lives** and **who can moderate**.

---

> The CLI is not on npm. Clone the release tag once:
> `git clone https://github.com/mptfire/hivequs.git && cd hivequs && git checkout v1.1.2 && npm ci`,
> then run `npm run sync -- …` from the repo.

## Use Case 1 — Plain Hive comments (no community)

*The fastest path: deploy the site, use Hive purely as the comment backend.*

```html
<script src="/assets/hivequs.iife.js" data-hivequs
  data-author="myblog"
  data-container-permlink="hivequs-container-2026"
  data-avatars="initials"></script>
```

```bash
npm run sync -- init-container --author myblog --site https://example.com/ --shard 2026
```

- Container is a normal root post under `@myblog` (no community tag). Appears once per year in the blog feed.
- **Moderation:** author-side only — ignore/mute accounts via any Hive front-end (PeakD → Followers → Mute); Hivemind propagates the mute to the widget automatically through the `observer` filter.
- Visitor comments keep their **default payout** — commenters can actually earn, which is an onboarding incentive.
- Container + anchors decline payout (`0.000 HBD`) by default; pass `--allow-payout` / set `allowPayout` if the site wants to earn from anchor upvotes.

**Limitation:** no mod team — only the site author's personal mute list.

---

## Use Case 2 — Community-moderated comments

*The site owner is a moderator/admin of an existing community; anchors and moderation live there.*

```html
<script src="/assets/hivequs.iife.js" data-hivequs
  data-author="myblog"
  data-community="hive-123456"
  data-container-permlink="hivequs-container-2026"></script>
```

```bash
npm run sync -- init-container --author myblog --site https://example.com/ \
  --community hive-123456 --shard 2026
```

- The yearly container is published **into the community** (`parent_permlink = hive-123456`, community tag first).
- The owner (and every community moderator/admin) can moderate through PeakD/Ecency directly — community `mutePost` actions are community-wide and Hivemind surfaces them to the widget automatically, no extra code.
- The signed-in **site owner** additionally gets a per-comment **"Mute Comment"** button inside the widget (broadcasts the `community` `mutePost` custom_json).
- **Requirements:** the `data-author` account must be a moderator/admin of that community. Creating a *new* community costs 10 HIVE; joining an existing mod team is free.

---

## Use Case 3 — Community-moderated comments + articles published there

*Use Case 2, plus the community is also the publication target for real articles.*

- Publish articles into the community with any Hive front-end or scheduler (PeakD, Ecency, InLeo — Hivequs intentionally does **not** create articles; that is a content workflow, not a comment feature).
- Bind each article's page on the website to its on-chain post via **Mode A** (`data-author` + `data-permlink`) — the site mirrors the community discussion 1:1.
- Keep Mode B container anchors for static pages that have no article.
- The whole community mod team moderates everything (articles + comment threads) from standard tools.
- Optional: `--allow-payout` on container anchors so site traffic generates community income.

Result: website ↔ community is a two-way mirror — one comment section, visible on both.

---

## Use Case 4 — Other patterns

| Pattern | Setup | Notes |
| --- | --- | --- |
| **Brand/team account** | Container under a shared brand account (e.g. a label or show account); team members hold its posting key via their signers | Multiple authors, one comment space |
| **Multi-site isolation** | Each site gets its own account + container | Natural thread isolation, per-site ownership |
| **Read-only mirror** | Mode A with no sign-in offered | Pure embedding of any public Hive thread |
| **Guestbook** | Mode B on a single homepage, `sort="newest"` | Minimal footprint |
| **Review sites** | Mode B per product page, `--allow-payout` on anchors | Reviewers earn; anchor income optional |
| **Multi-locale** | One container shard per locale (`--shard 2026-de`, `--shard 2026-fr`) | Keep the yearly prefix for rotation naming |
| **Music/podcast archives** | Crate Notes pattern: tracklist pages with pre-anchored threads | Demo: https://hivequs.ohbilly.de/ |

## Moderation surface summary

| Use case | Author ignore-list | Owner mute button in widget | Community mod team (external tools) |
| --- | --- | --- | --- |
| 1 — no community | ✓ | — | — |
| 2 — community-linked | ✓ | ✓ | ✓ |
| 3 — full integration | ✓ | ✓ | ✓ (articles too) |
| 4 — varies | ✓ | optional | optional |
