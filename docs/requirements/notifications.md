# Notifications and background synchronization

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: background notifications required for MVP (C36); server push-only credentials approved (C21). On-device network sessions/decryption keys remain local. Minimum iOS 26 and phones-only launch are confirmed. Notifications must support multiple devices per user under C52–C54; chat-upload lock ownership does not control notification eligibility.

## Proposed package

`packages/notifications` owns source push registration/listeners, device routing, APNs/FCM delivery, token rotation/revocation, bounded deduplication, and content-free delivery metrics. It is independent of paid-group inference and exclusive ingest reservations. Do not run a persistent push listener inside a temporarily tenant-reserved ingest worker.

Proposed files: `src/{index,register,upstream,dispatch,devices}.ts`; one network adapter only when its protocol is verified. Group membership/control identity stays in `control`; native notification extension/receiver and protected source credentials stay in `messenger`. A TypeScript/Bun-compatible receiver is a feasibility requirement: do not silently add a separate backend runtime if upstream code only supports another language.

## Flow

Source network push → server receiver registered with approved push-only material → APNs/FCM to the owner's device → native extension/receiver fetches/decrypts locally → notification and local cursor update. The main app and extension coordinate persistent state safely; React component mounting is not a wakeup mechanism.

The destination is not limited to the device holding a chat-upload lock. Route to the user's registered, non-revoked notification devices subject to their permissions/mute preferences. Deduplicate separately per destination so successful delivery to one device does not suppress the others. Each destination links directly to the source where supported. Prove its fetch/decrypt/push path per connector; multi-device notification intent alone does not prove connector support. No device-to-device relay is selected.

For iOS use a Notification Service Extension with shared app-group storage/keychain access and explicit concurrent-process ownership. Work must fit OS time/memory limits; do not initialize the entire React Native application or run LLM/media ingestion inside the extension. For Android use the tested native FCM/receiver path and respect background/Doze constraints. Resume always reconciles from durable cursors.

No durable raw push payload archive or push-body logging. Forward encrypted/opaque payloads transiently when that network provides them; inspect actual payloads and credential privileges per network. Persist only approved registration secrets, routing metadata and bounded delivery IDs/status. If a network exposes plaintext to the relay or requires full login/session custody, stop for a concrete decision.

## iOS 26 scope

`BGContinuedProcessingTask` can continue foreground-started user work, such as a large import, subject to OS cancellation/resource limits. It is not an indefinite background listener and does not replace APNs/NSE. Keep bulk import and notification reception separate. Device proof covers the actual supported iPhone class; do not treat reported Beeper NSE memory ceilings as an Apple guarantee.

## Release evidence

Default to sender and message preview under OS privacy and the user's app settings (C61). Do not bypass lock-screen restrictions. Preview text is transient notification content, not a reason to persist raw messages in the relay. Verify privacy changes across registered devices.

Prove WhatsApp, Instagram, and Facebook Messenger separately on both OSes: foreground, background, terminated, force-quit behavior as constrained by OS, reboot/locked state, offline catch-up, duplicates, token rotation, source account logout, revoked device, mute/privacy permission, correct tap target, and contention with foreground sync/import. Record gaps explicitly; foreground-only Meta delivery does not satisfy MVP scope.

Beeper's article verifies an architecture, not a drop-in reusable push backend or every protocol detail. The implementation spike must inventory reusable open-source components, distribution rights, source push registrations, and native bridge contracts. See [updated push research](../research/2026-09-27T20-52-43.push-relay-and-ios26.md).
