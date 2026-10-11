# Messenger client requirements

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: iOS 26+ and Android phones for MVP; tablets later. Local free filters, paid groups, background notifications, and reply-before-suggestion layout confirmed; native proof remains required. Multiple devices read/send through their own source links and receive notifications. Only one device streams a given chat for memory summarisation at a time, under a chat-upload lock (C53/C54).

## Client boundaries

`packages/client/messenger/` owns the React Native app, local free-group filters, local conversation database, native credential storage, upload outbox, group navigation, message rendering, composer, local suggestion/replyability cache, notifications, and connector send actions.

Keep connector lifetimes outside React component lifetimes. Native iOS app/notification extension access must coordinate shared state. Android reception/catch-up must respect lifecycle and power restrictions. Use typed native module boundaries and versioned shared ArkType API schemas.

## Requirements

| ID | Requirement / verification |
| --- | --- |
| U01 | One mixed-network chat list with visible source icons and account disambiguation; selecting a row never routes a send to another network. |
| U02 | Sidebar/drawer switches application groups; compact/wide arrangements preserve no-bottom-bar design. All Chats is the undeletable local view of all owner chats; it cannot upgrade or invite. Other groups show selected owner chats; paid groups are created separately. Select All includes future chats. |
| U03 | iOS 26+ uses native glass; Android follows the same structure using modern Material controls. Accessibility is required; no pre-iOS-26 visual compatibility mode is needed. |
| U04 | Text, image, file, audio, video, and location send/receive are capability-gated per connector; no calls. |
| U05 | Composer distinguishes pending send, confirmed send, retryable failure, permanent failure, and offline queue. Stable local command IDs reconcile source echoes. |
| U06 | Actual replies identified by explicit connector reply-to links appear before the suggestion options; model-classified replyable messages stay replyable after responses. Do not infer reply associations. Tapping one of the suggestion options (C104) fills the composer; a magic-wand button accepts prompts for refinement. Generation/refinement binds to draft/source/group revisions and never overwrites newer user edits. |
| U07 | Replyable references are stored and indexed locally by source/date; cached/late results preserve row geometry. |
| U08 | Persistent source login/session state and private keys stay in OS-appropriate protected native storage; no tokens in logs, analytics, group exports, or server uploads. C76 permits the transient device pairing code in React Native display state through a bounded typed native API. No dedicated native pairing renderer is required. |
| U09 | Keep fetched text and cache attachments on demand. Replacement phones relink to each source and use its available history mechanisms; no custom phone-transfer/export feature in MVP. Show missing history honestly; tenant memories are not raw-message backups. |
| U10 | Default notifications show sender and message preview, subject to OS privacy and app settings. Permission, focus/mute settings, network capability, push-token rotation, and revoked-device state are visible and tested. |
| U11 | Foreground resume always reconciles from durable cursors; notifications are hints, not the sole source of truth. |
| U12 | Chat assignment clearly explains which memories become shared; leaving/logout clears unauthorized caches. |
| U13 | Search/drilldown labels memory owner, source connector, timestamp, and source availability. Shared memory access does not imply raw history access. |
| U14 | Multiple devices link directly to each supported source network and can receive notifications. A per-chat upload lock permits one device at a time to stream that chat for memory summarisation; it does not restrict reading or sending and is not a device role. See the device/lease contract. |
| U15 | Retain fetched text locally subject to source deletion/account/device cleanup; cache attachments on demand with visible cache clearing. Keep local unsent media and upload retry obligations distinct from evictable cache. |
| U16 | Launch with an English UI; keep text resources ready for later localization. English/Chinese/Malay input, memory and suggestion behavior is required from launch, including code-switching. |
| U17 | WhatsApp onboarding primarily uses linked-device code pairing: collect the account phone number, show the returned pairing code in ordinary React Native UI, and wait for the user to enter it in WhatsApp. This links an existing account; it is not SMS registration. Support cancellation, expiry, source errors and completion without a custom native QR view or PNG bridge. Device-code runtime proof remains required; a prior QR probe does not establish it. |

## Proposed UI structure

- Onboarding: All Chats/local filters, connect network, permissions; app identity as needed for push and new paid-group creation. Paid creation explains sharing and selected historical memories.
- Messenger: group sidebar, unified chats, conversation history, stable inline reply slots, composer/attachment picker.
- Memories: source-cited personal/shared memory browser in paid groups and group search; show superseded history struck through with replacement links. Raw source drilldown remains owner-only.
- Settings: connections/devices, group members/roles, subscription/usage, privacy/delete account.

Native navigation, local SQL, network cache, and React view state have distinct ownership; do not duplicate the full conversation DB in a global in-memory store. Select libraries only after identifying actual need.

Malaysia-first content and input testing covers English, Chinese, Malay, and code-switching. Core networks are WhatsApp, Instagram, and Facebook Messenger; TikTok requires feasibility evidence. Background notifications for core networks are required; no foreground-only release fallback is approved. A multi-assigned chat has one owner conversation/send state and one composer draft across group views, with group-scoped suggestion context. Group switching preserves the draft text and revision; it must not send, replace or silently regenerate the draft. A new suggestion/refinement uses the active group and binds its group/context plus draft revision. A late result from the previous group cannot overwrite the current draft. One draft across group views does not imply cross-device raw-draft synchronization.

## Minimum runtime evidence

Phone layouts are in scope; tablet-specific layouts are deferred. The multi-device acceptance matrix covers independent source sessions, reading/sending, notification fan-out and competing upload locks. Follow [devices and chat-upload leases](devices-and-chat-leases.md); do not assume raw server storage or relay authorization when a connector cannot support direct linking.

The Android minimum is delegated to native-stack testing; record the selected floor, pinned dependencies and physical-device evidence in F01. Do not treat a framework baseline as proof of connector support. Fetched text retention does not promise that reconnecting a replacement phone can recover unavailable network history. Attachments needed for an active send or uncommitted upload must not be evicted as disposable cache; release or replay obligations explicitly before removing such files.

Both OSes, real devices; disabled notifications; network loss; process termination; reconnect; duplicate push; incoming burst; failed attachment; push tap to correct conversation; expired membership; account deletion; long history; large accessibility fonts; screen readers; glass contrast; keyboard and back gesture; skeleton-to-text row stability.

A screenshot, TypeScript build, or simulator pass alone cannot satisfy these requirements.
