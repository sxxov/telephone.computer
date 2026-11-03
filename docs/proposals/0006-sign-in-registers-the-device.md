# 0006 · SignIn registers the device, and a session is its device's

**Status.** Open, awaiting the chief architect. **Author.** server engineer (V2-12). Built this way on V2-12's branch;
reverting it is the "if declined" below.

## Problem

RFC §7.9 lists `DeviceService.Register` beside `AuthService.SignIn`, and §7.7 binds each session to its device. If
`SignIn` starts a session with no device and `Register` binds one, every call between the two has a session but no
device. That is v1's `device_registration_required` state, which each device-scoped handler had to refuse and each
client had to recover from. `Register` would have nothing else to do: a device's platform and model never change.

## Proposal

- `SignIn` takes the device's description (platform, model) and creates the device and its session in the one
  transaction that takes the token's nonce. The session token is the device's credential: control.db keeps one row per
  signed-in device, holding the token's digest, and no sessions table.
- `DeviceService` is `List`, `Revoke`, `SetPushRegistration` and `ReportSetup`. There is no `Register`.
- `SignOut` deletes the caller's device as `Revoke` deletes another, and its push registration goes with it (§7.7).

## Cost

None in code: one method and one state fewer. The RFC's §7.9 table loses `Register` when V5-04 writes
`docs/architecture.md`.

## If declined

`Register(description)` sets the device's description and `SignIn` takes none: two calls at every sign-in, and a
device listed without a description until the second lands.
