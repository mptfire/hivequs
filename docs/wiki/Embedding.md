# Embedding

## Mode B — Container auto-anchor (recommended for blogs)

The widget derives a deterministic anchor permlink from the page's canonical URL (`hq-<slug>-<sha256_8>`). The first signed-in **site owner** creates the thread with one click; or pre-anchor every page with [hivequs-sync-CLI](hivequs-sync-CLI.md).

```html
<script
  src="/assets/hivequs.iife.js"
  integrity="sha384-FROM_SRI_MANIFEST"
  crossorigin="anonymous"
  data-hivequs
  data-author="myblog"
  data-container-permlink="hivequs-container-2026"
  data-avatars="initials"
  data-enable-votes="true"
></script>
```

## Mode A — Explicit Hive post

Bind the widget to an existing Hive post (cross-post mirror):

```html
<script src="/assets/hivequs.iife.js" data-hivequs
  data-author="myblog" data-permlink="my-existing-post-permlink"></script>
```

## Notes

- Query strings, fragments, trailing slashes and host casing are stripped before hashing — URL variants never spawn duplicate threads.
- The widget mounts lazily: `data-lazy="immediate" | "visible" | "click"`.
- A `<meta name="hivequs:author" content="…">` tag can supply the account for whole-site setups.
