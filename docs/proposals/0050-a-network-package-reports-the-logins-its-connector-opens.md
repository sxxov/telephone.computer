# 0050 · A network package reports the logins its connector opens

**Status.** Accepted by the chief architect on 2026-12-14. It holds the RFC words of the ruling under
`plan/features/app-lifecycle.md`'s first "What is wrong" item (slice 12, V2-507), so builders copy them and do not
reword them. **Author.** Chief architect, ruling the messenger outcome's parked branches (proposal 0043).
**Tickets.** V2-507 (slice 12 of `app-lifecycle`).

## Problem

The lifecycle keeps the set of accounts whose clients are open. `Foreground` connects an account outside the set
and probes one inside it. A link's connector opens the login it makes: mautrix-whatsapp's `onLoginComplete` calls
`NewLogin`, connects the client, then waits up to 5 s for the prekey upload before it returns the complete step. The
core learns of the account at that step, so a `Foreground` in the gap calls `Connect` on a client that is open.
mautrix-whatsapp then stops the client's loops and reports an unknown error. The gap is the person's own return from
WhatsApp on one phone, at the end of a first link.

bridgev2 gives the network side one call for every login it loads, `NetworkConnector.LoadUserLogin`. It is public
interface, not private state, and `NewLogin` makes it before the login enters bridgev2's cache. The network package is
the core's `NetworkConnector`, and it already overrides `Init` the same way. So the package reports from there, and
RFC rule 10 holds: nothing is wrapped, intercepted or patched. bridgev2 promises no new-login event, and
`NetworkAPI.Connect` promises nothing for a client already open, so there is no upstream bug to fix.

The RFC says twice that a network package adds the probe alone. That is the text this proposal changes.

## The RFC words

In V2-507's commit:

§5.2, `networks/`, becomes:

> one small package per network: the upstream connector, its config overrides (golden-diffed against upstream's
> example config), its liveness probe, the report of each login its connector opens, its recorder tap and replay
> cases.

§5.6, "The lifecycle drives bridgev2's own calls.", its last sentence becomes:

> The network package adds the probe and, for a network whose login process opens the client it makes, a report from
> its `LoadUserLogin` of each login bridgev2 loads after the bridge has opened. The lifecycle leaves that client to
> its link, neither connecting nor probing it, until the link's complete step reports it (§5.2). The report never
> waits for the lifecycle's turn or for `core.sqlite`: bridgev2 holds its cache lock across the call.

## What it makes impossible

From the moment a link's login exists in bridgev2's cache, the lifecycle knows the link is opening it, so no
lifecycle call connects it twice, and none probes it before it is open. The report needs nothing from the person and
no upstream change.

## Cost to undo

Delete the override and the report, and the gap comes back. The complete-step report stays either way, because only
it comes after the connector has connected, which is when an away lifecycle disconnects the account.
