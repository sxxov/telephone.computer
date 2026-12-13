# 0053 · Android's device journeys run from their own test module

**Status.** Accepted by the chief architect on 2026-12-14, at the weekly steward pass, on the open-chat journeys
verdict's PROPOSE (`android/journeys/build.gradle.kts:1`). **Author.** Chief architect. **Tickets.** None: the module
landed in 369721a79; this records it and amends the RFC's row.

## Problem

RFC §9.1's L6 row places Android's device journeys in `android/app/src/androidTest`. They landed instead in
`android/journeys`, a `com.android.test` module whose own process drives the app's debug build through UiAutomator
(`telephone.android.journey`, `targetProjectPath = ":app"`). No decision recorded the change, so the RFC describes a
layout the tree does not have.

The module is the better boundary. An `androidTest` source set runs inside the app's process and can reach its files,
its singletons and its core; a test module reaches the app only as a person does, through the screen. A journey
proves what a person sees, so it should be unable to do more.

## Decision

Android's device journeys live in `android/journeys`, a test module that touches the app only through UiAutomator,
never its files or its process. iOS's stay in `ios/UITests`, whose XCUITest target already runs out of process. The
binding tests keep their places. RFC §9.1's L6 row names `android/journeys` in place of `android/app/src/androidTest`,
in this proposal's commit.

What this does not change: point 6 of §9.2, that journeys link a replay account in an app build with the `replay`
tag (proposal 0045 builds that build); until it lands, a journey signs in as dev over the fake inbox.
