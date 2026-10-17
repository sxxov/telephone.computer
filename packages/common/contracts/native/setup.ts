import { type } from "arktype";
import { SETUP_FACT_COUNTS_MAX, SETUP_FACTS_MAX } from "../limits";
import { NativeConnection } from "./read-model";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

// The setup checklist (C131, target §10): setup, first run and after, is a set
// of independent facts, never a chain of side effects. The sync service keeps
// the checklist in the connection's database and runs one reconciler over it;
// the app only reads it (`readSetupStatus`, and `onSetupStatusChange` hints)
// and reports the facts it owns itself (`reportSetupFact`).

/**
 * The facts, in checklist order. The sync service owns `device_registered`,
 * `chats_registered` and `sync_running`, the messenger core `chat_app_linked`
 * and `history_received`, and the session in the keychain `signed_in`; the app
 * reports `push_registered`, `space_active` and `first_suggestion_ready`.
 */
const SetupFactId = type(
  "'signed_in' | 'device_registered' | 'push_registered' | 'chat_app_linked' | 'history_received' | 'space_active' | 'chats_registered' | 'sync_running' | 'first_suggestion_ready'",
);

/** The facts the app reports itself, as its own call. */
const AppSetupFactId = type(
  "'push_registered' | 'space_active' | 'first_suggestion_ready'",
);

/**
 * Where one fact stands: `done`; `working` (its `ensure` runs or waits for an
 * event, `code` names the step); `needs_user` (only the person can fix it,
 * `code` names what to do); `failing` (its `ensure` failed and retries with
 * bounded backoff, `code` names why).
 */
const SetupState = type("'done' | 'working' | 'needs_user' | 'failing'");

/** A reason code: a step, a fix or a failure, never text of a chat. */
const SetupCode = type(/^[a-z_]{1,64}$/);

/** One content-free count of a fact, such as the conversations received. */
export const SetupCount = type({
  name: type(/^[a-z_]{1,32}$/),
  value: Count,
});
export type SetupCount = typeof SetupCount.infer;

/**
 * One fact of the checklist. `code` is null while `done`. `since` is when the
 * fact entered this state and code. `budgetMs` is how long it may stay
 * `working` or `failing` before it is stuck (0: no budget, as for `done` and
 * `needs_user`), and `stuck` says it is past that budget: the screen then
 * shows the reason and the fix, and the app reports `setup.stuck`.
 */
export const SetupFact = type({
  fact: SetupFactId,
  state: SetupState,
  code: SetupCode.or("null"),
  since: type("string > 0").atMostLength(64),
  budgetMs: Count,
  stuck: "boolean",
  counts: SetupCount.array().atMostLength(SETUP_FACT_COUNTS_MAX),
});
export type SetupFact = typeof SetupFact.infer;

/** Reads one connection's checklist. */
export const ReadSetupStatusRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type ReadSetupStatusRequest = typeof ReadSetupStatusRequest.infer;

/** Every fact of the checklist, in checklist order. */
export const ReadSetupStatusResponse = type({
  facts: SetupFact.array().atLeastLength(1).atMostLength(SETUP_FACTS_MAX),
});
export type ReadSetupStatusResponse = typeof ReadSetupStatusResponse.infer;

/**
 * Reports a fact the app owns, with the reason code (`working`, `needs_user`
 * and `failing` carry one) and counts. The report is idempotent: the same
 * state and code again changes nothing and keeps `since`. It answers the
 * checklist after the report, and the reconciler runs again, so a report is
 * also the trigger for the facts that wait on it.
 */
export const ReportSetupFactRequest = type({
  "+": "reject",
  ...NativeConnection,
  fact: AppSetupFactId,
  state: SetupState,
  "code?": SetupCode,
  counts: SetupCount.array().atMostLength(SETUP_FACT_COUNTS_MAX),
});
export type ReportSetupFactRequest = typeof ReportSetupFactRequest.infer;

/**
 * A content-free hint that a connection's checklist changed, naming the facts
 * that changed state, code or counts since the last hint; listeners read the
 * checklist again with `readSetupStatus`.
 */
export const SetupStatusChange = type({
  ...NativeConnection,
  facts: SetupFactId.array().atLeastLength(1).atMostLength(SETUP_FACTS_MAX),
});
export type SetupStatusChange = typeof SetupStatusChange.infer;
