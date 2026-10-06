# Reset an abandoned upload lease's local deadline

Status: **Implemented and senior-reviewed; consumed regressions and paired iOS fake continuation pass**. 2026-10-06, Asia/Kuala_Lumpur. Continues the approved WhatsApp flow and Plan049–052 upload lifetime contracts. No public API, deadline extension, provider retry, native migration, fixture reset or compatibility flag is added.

## Actual evidence and cause

The paired Plan054 iOS app completes its first genuine fake singleton through terminal/native ACK, but its next subset reports generic interruption. Read-only control evidence shows two redeemed upload sockets/tickets and only one stage admission. Scratch metadata records valid generation1 and generation2 lease operations for the same reservation/scope. A corrected live-WAL native read shows the fresh matching scope and two saved singleton bodies: first subset[0,1] received, second[1,2] pending on generation2. The immutable main-only snapshot missed this live state and is excluded from absence claims. No raw content or source network traffic was inspected.

Senior actual-source review identifies the client error in `messenger/src/data/ingest.ts`: expiry clears `recovery.lease` and rotates its operation ID, but leaves the prior positive `leaseDeadline`. Acquiring a fresh lease then takes `Math.min(oldDeadline, newDeadline, socketDeadline)`. An already expired old deadline wins, and the body digest/lease check throws before `declare`, despite the valid saved generation2 body. This explains the observed location; the consumed regression must establish causality before the edit. No worker replacement/reset is selected to hide this client error.

## Exact implementation plan and file fit

1. Extend the existing isolated consumed-client fixture in `tests/messenger/ingest-preparation.test.ts` or its current integration fixture. Use a fake monotonic clock and real `uploadPaidChat` owner. Establish the pre-fix failure: an abandoned expired lease followed by a valid new lease must reach declaration/terminal ACK, while a still-live idempotent replay keeps its original deadline. No sleeps, paid model, new production accessor or test-only application flag.
2. Root edits only the three existing lease-abandonment branches in `messenger/src/data/ingest.ts`:

   ```ts
   recovery.lease = null;
   recovery.leaseDeadline = 0;
   recovery.leaseOperationId = Crypto.randomUUID();
   ```

   Apply at expired-lease entry, explicit `lease_expired` response, and successful explicit cancel/release. Keep the live lease replay's existing minimum deadline, reservation/socket fences, native frozen bodies, authoritative lookup/ACK and no-retry behavior unchanged. A new lease gets its own bound; no old authority is extended.

3. Run the consumed regression and affected client/integration tests, required lint/root/mobile types/lint tests, formatting/diff and senior actual-diff review. Avoid repeating the entire canonical suite for this scoped lifetime correction unless a concrete additional risk appears.
4. Rebuild/install the signed local-origin Release app in place and preserve all source/old/fresh pending identities and restoration artifacts. Recover only the exact saved batch under a valid lease/reservation if service authority permits; do not extend expired worker authority or redispatch unknown paid work. If fixture authority has expired, record that boundary and select a reviewed fresh test scope without claiming old completion.
5. Continue fake completion/Show/Use, then genuine synthetic source ingestion with real memory/calendar/v3 suggestion and explicit edited WhatsApp Send. Record actual usage, native completion and UI/model quality separately. Update the ledger/handoff with any remaining decision gate.

The owner has already authorized inline implementation and conventional fixes for the full flow. Senior review selects this existing lifetime correction; no changed API or architectural divergence requires the planning sibling at this point.

The correction is committed as `109119e`. The subsequent actual foreground AI/Use/edit/quoted Send proof is complete in [Plan058](058-whatsapp-self-chat-ai-proof.md), with separate attribution-quality and resource-lifecycle gates.

## Execution evidence

Before the three-line production correction, the expired matching recovery receives a valid generation2 lease and fails with exactly `Native upload digest or lease mismatch`; only the lease frame is sent, without declaration/body/native ACK. The unchanged live replay scenario passes before the fix. After the correction, the existing consumed-client test file passes **8 tests, 173 assertions** with its multi-child test deadline set to60seconds: the fresh lease reaches generation2 declaration, binary body, committed terminal lookup and both native receipts; live replay retains its original deadline and operation ID despite a30second response. No provider call or sleep is used in either new scenario. Two existing multi-child cases exceeded the default5second test deadline in the first full-file run; the client-specific deadlines are unchanged.

Required lint, root/mobile typechecks, formatting and diff checks pass. Canonical lint tests pass **6/192** with a30second test deadline after the CLI child hit the default5second deadline during concurrent build. The signed arm64 iOS26.5 local-origin Release build passes, installs in place and launches PID16195. Ordinary trusted local sign-in, two observed chat registrations and the retained source pairing work. Three successive fake singleton subsets complete through the existing event/authoritative ALL/native ACK path; the earlier expired-deadline interruption does not recur.

The local fixture subsequently reaches the designed120second reservation expiry and correctly quarantines its sole worker/slot. It has no replacement manager; senior source review distinguishes this existing lifecycle gap from the corrected client error. A slot-only generation edit cannot bypass the tenant's quarantined reservation or preserve its immutable references safely. The principal has received concrete fresh-scope proof versus successor-reservation lifecycle proposals. No expiry is extended, no old authority is revived and no paid call is made at this checkpoint.
