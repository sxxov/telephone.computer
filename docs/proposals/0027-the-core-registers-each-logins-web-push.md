# 0027 · The core registers each login's web push with the server, then with its network

**Status.** Proposed. **Author.** Mautrix engineer. **Ticket.** V2-03 (c): push registration through
`PushableNetworkAPI`, with WhatsApp's web push pointed at the relay and `DeviceService.SetPushRegistration`.

## Problem
The network half exists upstream: mautrix-whatsapp's `RegisterPushNotifications(ctx, PushTypeWeb, endpoint)` makes
the login's push keys, keeps them in its metadata, and sends WhatsApp the endpoint (`pkg/connector/client.go:168`).
The server half exists too (V2-20): `SetPushRegistration` proves the gateway token by a challenge doorbell, then
returns `<server>/push/<secret>` for a login reference. Between them the core has nothing. No core API takes the app's
gateway token. Nothing mints a login's reference or keeps it (`core.named` is nil in production). The core's server
client (`core/sync.Client`) has no `SetPushRegistration`, and `Wake` ignores `Doorbell.challenge`. Wiring this is a
schema change, a core.sqlite migration, the server client and the lifecycle: well over 300 lines, mostly outside
`core/networks`.

## Proposal
1. Schema first (contracts engineer): a core API call, `SetPushToken(gateway, token)`, that the apps make whenever
   the OS gives them a token.
2. `core.sqlite` gets `push_reference(login_id PRIMARY KEY, reference UNIQUE)`: 32 random bytes, base64url, 43
   characters (the schema's bound). It is minted once per login, never from the account id, and deleted with the
   login. `core.named` reads it.
3. For each login whose client is a `PushableNetworkAPI` with a web `GetPushConfigs`, on `SetPushToken`, on a new
   login, and at `Start` once the token is known, the core calls `SetPushRegistration(gateway, token, reference)`
   through `core/sync.Client`, which already carries the session.
   An endpoint, once proven, goes to `RegisterPushNotifications(ctx, PushTypeWeb, endpoint)`.
4. `Wake` with `Doorbell.challenge` calls `SetPushRegistration` again with the echo, then step 3 for every login.
5. Owners: the core engineer for 2 to 4 (store, server client, lifecycle). The mautrix engineer for a replay in which
   the fake answers WhatsApp's `urn:xmpp:whatsapp:push` set, and asserts the endpoint and keys it carries. The
   security engineer reviews, since the endpoint is SECRET and the keys stay in `networks/*.sqlite`.
6. V2-03 closes on its Done when (the replays). This lands as its own ticket, after V2-20 (done).

## Cost
About 400 lines over three roles, and one schema commit. Until it lands, no network push reaches the relay. The
core still syncs on foreground and on the server's own doorbells.

## Considered
- Registering in `core/networks/whatsapp` alone: the token, the reference and the server client are the core's
  (RFC §5.6), and Instagram and Messenger need the same path (V6-01). That is the rule of two.
- APNs or FCM straight to WhatsApp (`PushTypeAPNs`/`FCM`): it needs WhatsApp's own app credentials, which we do not
  have, and it bypasses the relay that keeps nothing of the push (RFC §7.8).
