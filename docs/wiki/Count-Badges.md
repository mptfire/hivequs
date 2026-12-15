# Count Badges

Hydrate comment counts on index/listing pages without mounting the full widget. The IIFE bootstrap runs `hydrateCommentCounts(document)` automatically.

```html
<span
  data-hivequs-count
  data-author="myblog"
  data-url="https://example.com/posts/my-article"
>0 comments</span>
```

- `data-url` → deterministic permlink derivation (same as Mode B), or use `data-permlink` directly.
- Defaults fall back to `<meta name="hivequs:rpc">`, `<meta name="hivequs:author">`, `<meta name="hivequs:permlink-prefix">`.
- `data-count-only="true"` → render the bare number; `data-label-singular` / `data-label-plural` customize wording.
- Data source: `bridge.get_post_header`, falling back to `condenser_api.get_content` when the node omits `children` (real hivemind behavior on all major nodes).
- Concurrency capped at 6 parallel lookups; failures leave the placeholder text untouched.
