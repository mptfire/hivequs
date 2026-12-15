<!--
Security-sensitive repo: Posting-only firewall, no DOM string-HTML sinks,
30 KB gzip budget. If your change touches any of these, say how you preserved them.
-->

## What does this PR change?

<!-- One or two sentences. Reference the issue with Fixes #N if applicable. -->

## Type

- [ ] Bug fix (behavior change with a failing-then-passing test)
- [ ] Feature (no new runtime dependencies; runtime deps are `preact` only)
- [ ] Docs / comments only (zero bundle impact)
- [ ] Build / CI

## Security checklist

- [ ] No DOM string-HTML sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `dangerouslySetInnerHTML`, `eval`, `new Function`)
- [ ] Posting-authority-only surface preserved (no Active/Owner paths)
- [ ] No new outbound hosts — or CSP examples + privacy docs updated in this PR
- [ ] Wallet replies still fail closed (explicit success flag + non-empty tx id)
- [ ] No keys, secrets, or private history referenced

## Verification (all mandatory — paste command output, not summaries)

```bash
npm run typecheck   # exit: 
npm run lint        # exit: 
npm test            # exit:  — tests passed
npm run build       # exit:  — gzip bytes:      (budget 30,720)
npm run test:e2e    # exit:  — browsers: 
```

## Screenshots / evidence

<!-- For UI changes: before/after. For security changes: the adversarial test. -->
