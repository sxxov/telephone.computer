# Plan 045 — Practical engineering group picker

Status: **owner-directed layout simplification; senior-reviewed implementation**, 2026-10-05, Asia/Kuala_Lumpur. The owner defers XCTest and directs that the temporary engineering UI fit the available test controls. This supersedes Plan044's prohibition on rearranging this test UI. No final production layout or new API is selected.

## Resolved scope and references

Use the existing `messenger/src/features/chats/MessengerHome.tsx` drawer and the messenger-ui workflow. This current engineering screen is the actual App entry used by the retained-account test, not a separate mobile synthetic fixture. The ignored `docs/scratch/plan038-retained-local.ts` supplies the disposable local control/worker services. Source APIs, auth, observed-chat registration, preparation, upload and suggestion handling stay on their existing ordinary paths.

The owner explicitly authorizes practical test-UI simplification. Sol reviewed the current JSX and selected the smallest reorder: paid-group heading/status/rows first, followed by the existing local-filter heading/explanation/rows, inside the same bounded list. The one synthetic active paid group should therefore be directly tappable. Many paid groups can still overflow; this is not a general scrolling repair or a production accessibility claim.

## File fit and implementation steps

1. Move existing JSX only in `messenger/src/features/chats/MessengerHome.tsx`. Put Paid groups and its unchanged status/rows before Local filters. Move the existing local heading/explanation immediately above `filters.map` inside the list. Preserve list bounds, All Chats/free filters, Create/Delete, More/Refresh controls and all handlers/state/authorization. Add no test flag, fake selected group, helper, endpoint, native edit or input driver.

   ```tsx
   <ScrollView
     nestedScrollEnabled
     style={[styles.filterList, { maxHeight: Math.max(96, height * 0.3) }]}
   >
     {/* Existing paid-group heading, status and rows */}
     {/* Existing local-filter heading, explanation and rows */}
   </ScrollView>
   ```

2. Run root/mobile typechecks, lint and required lint fixtures; format/diff-check the changed files. No layout-mirroring unit test or new test dependency is needed. Run a signed incremental iOS26.5 Release build with the exact current loopback origin and retained native014 framework; do not install the separately built native015 observer.
3. Update the paired Simulator app in place, preserve its native credentials and local rows, and verify the active synthetic paid row is visible without a swipe. Continue the already approved ordinary Prepare → Upload → terminal/common-read → Use suggestion → draft flow within one conversation. Source Send stays disabled. Report each actual result and retain any blocking source/processing decision.
4. Update Plan044, handoff and ledger to mark XCTest owner-deferred and remove its driver authorization as a current blocker. After the local test, remove the exact renewed root profile, verify fresh same-certificate HTTPS rejection, stop/drain the owned listeners and restore the saved normal-origin native014 artifact in place. Do not reset/relink/uninstall the paired app or delete existing filters.

## Evidence boundaries

The reorder is reversible and changes presentation only. Static/build success is not native upload or AI proof. The retained local test uses genuine observed source data, real native currentness/authenticated transports and a fake external model; any resulting output proves engineering wiring, not paid-provider quality or whole-history coverage. Android, physical devices, production layout, source Send, history import, background notifications and Fly remain separate gates.

Disk preparation found approximately315MiB free. Removed only this sprint's disposable `/private/tmp/telephone-gocache` compiler cache, recovering about2.1GiB; the toolchain, separate observer framework, normal baseline app, current build and paired data remain available.

## First execution and fixture correction proposal

The JSX reorder passes Sol's actual-diff review, lint, root/mobile typechecks and six lint fixtures/192 assertions. The signed Release build passes, retaining the unchanged native014 framework; in-place install/restart launches PID57954. The active synthetic paid group is immediately visible and selected with one tap, without a swipe or owner handoff. One actual registered chat appears and opens; native preparation saves two selected genuine candidates with zero deferred.

The first ordinary Upload attempt returns `ingest_pool_exhausted`. Read-only control counts are worker slots0/reservations0/requests0; fake-provider calls remain0. The ignored harness starts the worker but never registers its fixed pool slot. This is a fixture setup omission, not an exhausted real fleet or a source failure. Sol and the Luna source audit identify the existing integration fixture at `tests/integration/observed-work-path.test.ts:825` as the supported seed shape. No raw packet, reservation, source evidence, model output or terminal receipt is to be injected.

The running process keeps its random RPC secret only in a closure. A separate guessed slot digest cannot authenticate and secret extraction is unnecessary. The proposed correction is:

1. Copy only the four exact current test leaf cert/key files from the owned `/private/tmp/telephone-plan038-FX6awp/tls` into a fresh owned0700 staging directory; preserve0600 files, fingerprints/SANs/validity and key/cert correspondence. Do not read or copy native source credentials or expose private key bytes.
2. Stop/drain the exact current harness and profile HTTP listener; verify52549/52550/52551 listeners absent. Preserve the installed exact profile. Its existing trust accepts the same leaf identities at the same hosts; no new certificate installation, trust action or app-origin rebuild is needed.
3. Edit only ignored `docs/scratch/plan038-retained-local.ts` for this fixture run: use the same fixed52549/52550 ports and staged exact TLS files rather than generating new identities, retaining a fresh owned private DB/scratch directory and newly generated RPC/auth secrets. After empty fresh worker scratch and actual loopback-listener/TLS probes, insert exactly one available slot with the current resource tuple, `/upload`, synthetic lifecycle/clean-receipt identifiers, current verified timestamp and `ingestWorkerCredentialDigest(deriveIngestWorkerCredential(rpcSecret, resource))`. Preserve all ordinary worker responses and startup failure cleanup. Add no product API, generic resume mode, source/terminal/ready injection or database reuse.
4. Sign in and register the genuine observed chat again through ordinary UI against the fresh synthetic server identity. Check saved preparation behavior rather than inventing a source window or discarding native obligations; then use Prepare/Upload and the unchanged server paths. Any unrecoverable old preparation state is a separate measured gate. Track source scope and fake-provider call counts honestly.
5. Retain the same profile removal/same-certificate rejection/listener drain/normal-origin restoration cleanup. The one synthetic slot does not prove production I13 destruction/replacement, which remains deferred.

Sol selected this narrow fixture restart. The principal approved all five steps and the exact existing integration seed reference before the ignored fixture code change, with actual-diff review and strict preserved-identity/drainage/native-obligation boundaries. The owner-deferred XCTest route is not a dependency.

## Corrected fixture execution checkpoint

Only the four exact existing test cert/key files were staged into owned0700 `/private/tmp/telephone-plan038-tls-wls5_lyk`, each0600. Byte hashes, public fingerprints, key/cert match, SANs and validity passed. The old profile HTTP process exited0; the old harness's ordinary stop exited0 after its awaited worker/service/database close path removed its owned directory. All three old listeners52549/52550/52551 were verified absent before port reuse.

The ignored fixture now copies these preserved identities, uses the same fixed loopback ports and inserts the matching initial slot after empty-scratch/listener/TLS checks. Sol's actual-source review finds no blocking mismatch. Misleading static `tlsTrust:not-installed` and `sourceWork:not-started` status fields were removed; actual fake-provider call count remains. Startup passes on fresh owned `/private/tmp/telephone-plan038-yI2DJd`; read-only counts show exactly one available slot, zero reservations/requests and empty worker scratch. Both current certificate bytes/fingerprints match staged identities. No new trust action, app API, native rebuild, source/work/terminal injection or guessed secret was used.

The next ordinary UI action reports a locked Mac and failed automatic unlock. Owner unlock is pending. Fresh synthetic sign-in/registration, cross-scope saved-window replay, upload/terminal/common-read/draft-tap remain unproved. The exact retained profile and owned listeners remain installed/running for this finite test; later same-certificate rejection and complete cleanup are still required.
