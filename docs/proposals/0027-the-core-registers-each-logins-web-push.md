# 0027 · The core registers each login's web push with the server, then with its network

**Status.** Accepted with changes by the chief architect, 2026-11-23 (folded in below). It goes once its ticket lands.
**Author.** Mautrix engineer. **Ticket.** "Register each login's web push with the server, then with its network"
(core-engineer; needs V2-03, V2-20), which takes V2-03's push-registration bullet.

## Problem
Both ends exist. mautrix-whatsapp's `RegisterPushNotifications(ctx, PushTypeWeb, endpoint)` makes the login's push
keys, keeps them in its metadata, and sends WhatsApp the endpoint (`pkg/connector/client.go:168`). The server's
`SetPushRegistration` (V2-20) proves the gateway token by a challenge doorbell and returns `<server>/push/<secret>`
for a login reference. The core between them has nothing. No core API takes the app's token, no reference is minted
(`core.named` is nil in production), `core/sync.Client` has no `SetPushRegistration`, and `Wake` ignores
`Doorbell.challenge`. That is well over 300 lines, mostly outside `core/networks`.

## Proposal
1. Schema first (the contracts engineer reviews it): a core API call, `SetPushToken(gateway, token)`, which the apps
   make at every launch and on rotation. The same commit drops "never the key "data", which mautrix-whatsapp decodes
   as an object" from `Doorbell`'s comment.
2. Two new columns on core.sqlite's `account`, which is already UNIQUE (network, login_id) and goes with the login:
   the reference (32 random bytes, base64url, 43 characters, never from the account id), and a `shared/` digest of
   the token its endpoint is for. `core.named` reads the reference.
3. One idempotent ensure, which V4-01's reconciler adopts as SETUP_STEP_PUSH_REGISTERED's. It first calls
   `SetPushRegistration` with no login, which sets the device's ring for the server's own doorbells and proves the
   token. Then it takes each pending login, one whose digest differs from the token: `SetPushRegistration` with its
   reference, then `RegisterPushNotifications`. The digest is written only once that succeeds. Each call rotates the
   endpoint, and the relay answers 410 on the old one, so an unchanged token registers nothing.
4. The network half is an IQ on a live socket, so it runs only for a connected login, in the foreground. It is
   triggered by `SetPushToken`, by the token's proof, and by a login turning CONNECTED in the foreground, which
   covers a new login and a failed IQ.
5. A challenge doorbell only echoes the challenge, in any state (`Wake` drops a foreground doorbell). It connects no
   login, so §5.6's rules stand. For V4-14: on iOS the challenge goes as a background push, not through the NSE.
6. Done when a replay sets a token twice, WhatsApp gets the endpoint once, and its doorbell wakes that login alone.
   The mautrix and security engineers review: the endpoint is SECRET, and the keys stay in `networks/*.sqlite`.

## Considered
- Registering in `core/networks/whatsapp` alone. The token, the reference and the server client are the core's
  (RFC §5.6), and Instagram and Messenger need the same path (V6-01).
- APNs or FCM straight to WhatsApp. That needs WhatsApp's own app credentials, and it bypasses the relay.
- A table keyed by login_id alone, and registering at `Start`. `account` already holds the login, and `Start` has no
  live socket.
