# Signers (Posting-key only)

Hivequs enforces a Posting-authority-only firewall at the type level **and** at runtime (`comment`, `comment_options`, `vote`, community `mutePost` only). Active/Owner operations are unrepresentable and rejected.

| Provider | Detection | Notes |
| --- | --- | --- |
| **Fire Hive Key Signer** | `window.fireHiveSigner` / `window.fire_hive_signer` | 130-char lowercase-hex `requestSignBuffer` challenge enforced; direct broadcast or sign-only `requestSignTx` → RPC broadcast |
| Hive Keychain | `window.hive_keychain` | Standard Keychain wire contract |
| Peak Vault | `window.peakvault` | |
| Hive Wallet (UWP) | `window.hive` | |
| HiveAuth Mobile | relay `wss://hive-auth.arcange.eu` | Lazy-loaded chunk; QR rendered as Trusted-Types-safe SVG |
| Custom | `window.Hivequs.registerSigner(adapter)` | Programmatic registration |

## Fire Hive Key Signer compatibility notes

- Detection prefers the native global; a Keychain-compatible shim flagged with `window.hive_keychain.fireHive = true` is also recognized as Fire.
- Sign-in uses the canonical buffer `hivequs-auth-v1 / account:<u> / origin:<origin> / expires:<unix>`; the returned signature must match `^[0-9a-f]{130}$`.
- Sign-only providers get a TaPoS header built from `database_api.get_dynamic_global_properties` and broadcast via `condenser_api.broadcast_transaction_synchronous`.

## Session storage

`sessionStorage["hivequs:session"]` holds only `{ username, provider, expiresAt }` — never keys, never the signed challenge.
