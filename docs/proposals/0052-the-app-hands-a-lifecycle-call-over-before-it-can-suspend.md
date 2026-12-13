# 0052 · The app hands a lifecycle call over before it can suspend

**Status.** Accepted by the chief architect on 2026-12-14. It holds the RFC words of the ruling under
`plan/features/app-lifecycle.md`'s "Chief architect: V2-196 is blocked on Swift lifecycle submission", so builders
copy them and do not reword them. **Author.** Chief architect, ruling the messenger outcome's parked branches
(proposal 0043). **Tickets.** V2-196 (slice 3 of `app-lifecycle`), in its preparatory contracts commit.

## Problem

RFC §5.5 says "Calls run concurrently, so only awaiting an answer orders them." For the lifecycle's calls that has
not been true since the core began counting them: `core/api`'s `Call` counts a `Foreground`, `Background` or `Wake`
before it returns (`TrackLifecycleCall`), and a `Foreground` ends every `Background` and `Wake` counted before it.
So the order in which the app hands lifecycle calls over decides how they meet, and RFC §5.6's adapter sends
`Foreground` at once, without awaiting anything.

The generated Swift client could suspend before its call reached `Call`, so a `Background` could arrive after a
newer `Foreground`. The ruling makes the hand-off synchronous: `CoreTransport`'s one unary requirement becomes a
non-`async` `submit` that returns an answer handle, and the lifecycle client's methods return that handle. Kotlin's
suspend client already reaches `Call` before it suspends. The transport's shape is not RFC text; the ordering
promise is.

## The RFC words

In V2-196's contracts commit, §5.5, "Answers reach a sink", its last sentence becomes:

> Calls run concurrently, so only awaiting an answer orders them, except the lifecycle's. The core counts each
> lifecycle call as `Call` receives it, so the order the app hands them over in decides how they meet (§5.6), and
> each app's client hands a lifecycle call over before it can suspend.

## What it makes impossible

A `Background` the adapter decided to send cannot reach the core after a `Foreground` it sent later. In Swift a
suspension between the adapter's check and the hand-off no longer compiles, because the method that hands over is
synchronous.

## Cost to undo

Return the lifecycle client to `async` methods, and the reversal the probe measured (12 in 10,000 trials) comes back.
