# Signers (Posting-key only)

Hivequs enforces a Posting-authority-only firewall at the type level **and** at runtime (`comment`, `comment_options`, `vote`, community `mutePost` only). Active/Owner operations are unrepresentable and rejected.

| Provider | Detection | Notes |
| --- | --- | --- |
| **Fire Hive Key Signer** | `window.fireHiveSigner` / `window.fire_hive_signer`, or the extension's Keychain-compatible shim on `window.hive_keychain` | 130-char lowercase-hex `requestSignBuffer` challenge enforced; raw `broadcast` is refused → automatic fallback to sign-only `requestSignTx` → site RPC broadcast |
| Hive Keychain | `window.hive_keychain` | Standard Keychain wire contract (native broadcasts) |
| Peak Vault | `window.peakvault` | |
| Hive Wallet (UWP) | `window.hive` | |
| HiveAuth Mobile | relay `wss://hive-auth.arcange.eu` | Lazy-loaded chunk; QR rendered as Trusted-Types-safe SVG |
| Custom | `window.Hivequs.registerSigner(adapter)` | Programmatic registration |

## Fire Hive Key Signer compatibility notes

- Fire Hive Login (v0.2.x) does not expose `window.fireHiveSigner`; it claims `window.hive_keychain` with a Keychain-wire-compatible shim and does NOT set any `fireHive` flag. Detection therefore flows through the Hive Keychain adapter.
- The shim refuses raw `broadcast` requests (`Fire Hive Login does not support "broadcast".`) but implements sign-only `requestSignTx`. When `requestBroadcast` fails with an unsupported-method error, Hivequs automatically falls back: TaPoS header built from `database_api.get_dynamic_global_properties`, transaction signed by the wallet, broadcast via the site's own `condenser_api.broadcast_transaction_synchronous`. User denials and RPC failures still surface unchanged (no re-prompt loop).
- Sign-in uses the canonical buffer `hivequs-auth-v1 / account:<u> / origin:<origin> / expires:<unix>`; the returned signature must match `^[0-9a-f]{130}$`.

## Session storage

`sessionStorage["hivequs:session"]` holds only `{ username, provider, expiresAt }` — never keys, never the signed challenge.
