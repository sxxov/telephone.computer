import { type } from "arktype";
import { SETUP_FACT_COUNTS_MAX, SETUP_FACTS_MAX } from "../limits";
import { SourceNetwork } from "../source";
import { Unauthenticated } from "./errors";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

// The summary has the shape of the native checklist's facts (`native/setup.ts`: `SetupFact`, C131), so the
// sync service forwards what `readSetupStatus` returns. Where the two differ, this one is stricter, because
// it is a request and leaves a phone: no undeclared key, and `since` is a timestamp, not free text.
// tests/common/contracts/device-setup-sync.unit.test.ts fails when either moves without the other.

/** A reason code: a step, a fix or a failure, never text of a chat. */
const SetupCode = type(/^[a-z_]{1,64}$/);

/** When a fact entered its state, as RFC 3339 (`2026-10-17T08:00:00Z`). It is the only time the summary holds. */
const SetupSince = type(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/,
);

/**
 * One fact of a connection's checklist, as the sync service reports it. `code`
 * is null while `done`; `budgetMs` is how long the fact may stay `working` or
 * `failing` before it is stuck (0: no budget), and `stuck` says it is past
 * that. `counts` are named numbers (conversations received, chats created).
 * Fact ids, states, codes, counts and times only: nothing of a chat fits.
 */
export const SetupSummaryFact = type({
  "+": "reject",
  fact: "'signed_in' | 'device_registered' | 'push_registered' | 'chat_app_linked' | 'history_received' | 'space_active' | 'chats_registered' | 'sync_running' | 'first_suggestion_ready'",
  state: "'done' | 'working' | 'needs_user' | 'failing'",
  code: SetupCode.or("null"),
  since: SetupSince,
  budgetMs: Count,
  stuck: "boolean",
  counts: type({
    "+": "reject",
    name: /^[a-z_]{1,32}$/,
    value: Count,
  })
    .array()
    .atMostLength(SETUP_FACT_COUNTS_MAX),
});
export type SetupSummaryFact = typeof SetupSummaryFact.infer;

/**
 * `PUT /v2/devices/self/setup`: the calling device's setup summary (C131)
 * for one connection, which is the connection's whole checklist (facts it
 * leaves out are no longer reported) and replaces what the API holds for that
 * network. Each connection has its own checklist, so each network is stored
 * apart. A fact appears at most once.
 */
export const PutSetupSummary = type({
  "+": "reject",
  network: SourceNetwork,
  facts: SetupSummaryFact.array()
    .atLeastLength(1)
    .atMostLength(SETUP_FACTS_MAX)
    .narrow(
      (facts) => new Set(facts.map((fact) => fact.fact)).size === facts.length,
    ),
});
export type PutSetupSummary = typeof PutSetupSummary.infer;

/**
 * `stored` means the summary is kept with the device. `too_soon` (429, with
 * `Retry-After`) means the device wrote this network's summary less than the
 * minimum interval ago (another network's write does not count): nothing was
 * stored and the caller sends its newest summary after `retryAfterMs`.
 * `device_registration_required` (409) means the session has no device, or
 * its device was revoked: the sync service registers again.
 */
export const PutSetupSummaryResult = type({ "+": "reject", kind: "'stored'" })
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({
    "+": "reject",
    kind: "'too_soon'",
    retryAfterMs: type("number.integer >= 1").atMost(Number.MAX_SAFE_INTEGER),
  })
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or(Unauthenticated);
export type PutSetupSummaryResult = typeof PutSetupSummaryResult.infer;
