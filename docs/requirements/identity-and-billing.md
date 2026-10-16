# Identity, roles, and group billing

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: simple conventional selection delegated by Q16; Stripe preferred by Q17. See [research](../research/2026-09-27T20-52-44.simple-auth-and-group-billing.md).

## Selected planning direction

Better Auth self-hosted in `packages/control`, with the Kysely/Turso control database integration subject to F03 proof and the Expo native client subject to F02/native integration checks. Sign-in is Sign in with Apple (iOS) and Sign in with Google only (C126); email and password sign-in, email verification and reset were removed. Keep session revocation and device logout. Use the library's identity-token and session handling; never write a custom authentication protocol. The owner supplies the Apple and Google client ids (Apple Developer Program, C112; Google Cloud OAuth clients). Free setup is a goal, not a promise of zero ongoing operational cost.

Free group creation is local and works without an AI tenant database or server group. App identity/push registration can exist independently. Provision one owner memory DB only when paid AI is activated; account-to-tenant identity stays stable across paid groups.

Initial paid-group creation can durably enter `provisioning` after a verified operator pilot grant is bound. External database creation/migration occurs outside the control transaction. Activate only after trusted tenant DB readiness is verified and the group is still entitled; failures retain the same group and consumed grant for reconciliation. This initial owner-DB gate is separate from later members' tenant readiness and from a paused former-paid group's 30-day recovery.

## Role matrix — proposed simple default

| Action | Owner | Admin | Member |
| --- | --- | --- | --- |
| Own messaging, own chat assignment, eligible shared memories | Yes | Yes | Yes |
| Invite/remove ordinary members | Yes | Yes | No |
| Manage billing and group card through provider | Yes | Yes | No |
| Promote/demote admins, transfer ownership, delete group | Yes | No | No |

All Chats is a local view with no server role/tier or upgrade/invitation flow. The role matrix applies to separately created paid groups. One role per user/group. The same person may have a different role elsewhere. Do not allow removal of the last owner before transfer. Invitations are single-purpose, expiring, revocable and verified at acceptance; an invitation alone grants no memory access. Exact expiry is an operational contract value selected before implementation.

## Billing and entitlements

C62 explicitly defers final prices, included AI allowances and live payment collection until pilot cost/quality evidence. Pilot groups receive operator-granted test entitlements checked server-side; this is not a client-side access bypass or conversion of free local filters. Create new server-backed AI groups as already specified. Keep usage attributed to groups/jobs; test usage is not a debt to collect retroactively. This planning decision authorizes no live billing setup or real-message provider use.

Paid groups own the subscription, linked payment method and usage attribution. Stripe Checkout/Customer Portal is preferred for a permitted sales route; admins access it through an authenticated server endpoint that verifies group authority. Keep Customer/subscription/payment-method identifiers only. Verify signed webhooks, deduplicate provider event IDs, and reconcile current status before changing entitlements.

When a paid group loses its paid entitlement, pause AI and sharing and retain its server state for 30 days. Start recovery from the effective entitlement end, not an earlier cancellation request that leaves paid access active. Record the UTC expiry explicitly; recovery must reconcile paid entitlement before restoring access. At expiry, revoke remaining invitations/assignments and delete group caches, dependencies and membership state idempotently. Keep only separately justified content-free billing/deletion receipts. Recreating a paid group after expiry creates a new identity. The retained record is a suspended former-paid group, not active free AI backing. Group disposal does not authorize deleting owner memory history. The current memory rule permits erasure on account deletion; retain that distinction even if no active group remains. Keep local chat filters usable.

The first requesting paid group funds each deduplicated memory-processing job. Claim the job and its funding group atomically before inference; concurrent requests from other groups reuse the same work or committed owner-held memories without another extraction charge. Deduplicate within the owner tenant using source revisions and extraction version; never use this as cross-tenant access or billing authority. Charge suggestion/refinement work to its active paid group. Content-free usage receipts reconcile retries without duplicate billing; this does not promise exactly-once provider execution after a crash. Both commercial price offers remain undecided.

Storefront billing route is still a release decision. The Stripe preference does not justify an unreviewed in-app payment link. No live account/payment setup is part of this planning task.

## Acceptance

Test native sign-in (wrong audience, expired token, bad or replayed nonce)/logout/session expiry, guessed tenant IDs, revoked device, partial tenant provisioning, owner/admin/member differences across groups, unauthorized portal creation, forged/duplicate/out-of-order webhooks, parallel paid-creation requests, payment failure, suspended access, recovery immediately before expiry, expiry concurrent with payment, repeated disposal, and cross-group extraction races. Verify no AI/sharing while paused, one paying group per job, no duplicate extraction charge for reuse, and owner memory survival after group disposal. Keep identity tokens, nonces, emails, provider secrets and card details out of logs.
