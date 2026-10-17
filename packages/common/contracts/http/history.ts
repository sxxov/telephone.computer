import { type } from "arktype";
import { HISTORY_STATUS_PAGE_MAX, MAX_HISTORY_RUN_WINDOWS } from "../limits";
import { ChatKey } from "../primitives";
import { HexSha256 } from "../upload";
import { HistoryPaused, QuotaExhausted, Unauthenticated } from "./errors";
import { JobId } from "./stream";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/** History run ids are UUIDv7 tokens minted by the API. */
const HistoryRunId = JobId;

export const HistoryParams = type({ "+": "reject", chatKey: ChatKey });

/** One window of a device-planned history run: content-free, like a live window's descriptor. */
const HistoryWindow = type({
  "+": "reject",
  fromSeq: Count,
  throughSeq: Count,
  messageCount: Count,
  digest: HexSha256,
}).narrow(
  (window) =>
    window.throughSeq >= window.fromSeq &&
    window.messageCount <= window.throughSeq - window.fromSeq + 1,
);

/**
 * `POST /v2/chats/{chatKey}/history-runs`: the device holding the chat's
 * upload lock plans a run of history windows, oldest first, without overlap
 * (target §4.4). `discovered` and `fetched` are the device's message counts
 * for the history this run covers; the messages themselves go only to the
 * run's workers. `committed` counts the fetched messages the owner's tenant
 * already held (another device uploaded them), which the device left out of
 * the windows; the run counts them processed from the start (M3b). Posting
 * the same plan again returns the same run and moves its jobs to the lock
 * generation the device now holds.
 */
export const StartHistoryRun = type({
  "+": "reject",
  windows: HistoryWindow.array()
    .atLeastLength(1)
    .atMostLength(MAX_HISTORY_RUN_WINDOWS),
  discovered: Count,
  fetched: Count,
  "committed?": Count,
}).narrow(
  (run) =>
    run.fetched <= run.discovered &&
    (run.committed ?? 0) <= run.fetched &&
    run.windows.every(
      (window, index) =>
        index === 0 || window.fromSeq > run.windows[index - 1]!.throughSeq,
    ),
);
export type StartHistoryRun = typeof StartHistoryRun.infer;

/** One `history` job of a run: the window index range it covers, which the device streams on request. */
const HistoryJob = type({
  "+": "reject",
  jobId: JobId,
  fromWindow: Count,
  throughWindow: Count,
});

/**
 * `created` is a new run and `existing` the run already planned with the same
 * windows; either way the device streams its jobs in order through their ids.
 * `not_entitled`: no paid group the chat is assigned to can fund it (C46).
 * `quota_exhausted` (with `Retry-After` until the period ends, C134): the
 * funding Space has no import gift or monthly messages left; nothing was
 * created. A run that starts takes what is left for its messages, and the
 * rest of the run goes on as it commits. `history_paused` (with `Retry-After` until the period ends, BP-04): the
 * Space's history paused itself at the gift plus its share of the period's messages, or the member paused their own;
 * nothing was created, and the device waits for the change feed. A run takes at most that share, so the rest of the
 * period stays for live messages. `capacity_exhausted` (with `Retry-After`): the run's jobs do not fit the queue now;
 * nothing was created.
 */
const StartedRun = {
  "+": "reject",
  runId: HistoryRunId,
  jobs: HistoryJob.array()
    .atLeastLength(1)
    .atMostLength(MAX_HISTORY_RUN_WINDOWS),
} as const;
export const StartHistoryRunResult = type({ ...StartedRun, kind: "'created'" })
  .or({ ...StartedRun, kind: "'existing'" })
  .or({ "+": "reject", kind: "'upload_lock_required'" })
  .or({ "+": "reject", kind: "'not_entitled'" })
  .or(QuotaExhausted)
  .or(HistoryPaused)
  .or({ "+": "reject", kind: "'capacity_exhausted'" })
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or(Unauthenticated);
export type StartHistoryRunResult = typeof StartHistoryRunResult.infer;

const HistoryRunState = type("'active' | 'paused' | 'cancelled' | 'done'");

/** `GET /v2/chats/{chatKey}/history?before=<runId>`: older runs than `before`. */
export const HistoryStatusQuery = type({
  "+": "reject",
  "before?": HistoryRunId,
});

/**
 * Message counts for a run's history. `discovered` and `fetched` are what the
 * device reported; `processed` (committed windows, and the messages another
 * device had already uploaded), `failed` (windows whose job failed for good)
 * and `unavailable` (windows the device could no longer supply) come from the
 * server. The rest is still to be processed.
 */
const Coverage = type({
  "+": "reject",
  discovered: Count,
  fetched: Count,
  processed: Count,
  failed: Count,
  unavailable: Count,
});

const HistoryRunStatus = type({
  "+": "reject",
  runId: HistoryRunId,
  state: HistoryRunState,
  windowsTotal: Count,
  windowsCommitted: Count,
  coverage: Coverage,
  /** Cost so far from the usage ledger, with the reserved cost of calls whose usage is unknown; `costKnown` is false while any is. */
  costMicros: Count,
  costKnown: "boolean",
  /** The run's next job; `queuePosition` is null once it has a machine, 1 is next. */
  nextJob: type({
    "+": "reject",
    jobId: JobId,
    queuePosition: Count.or("null"),
  }).or("null"),
});

/** A chat's history runs, newest first; `next` names the page of older runs. */
export const HistoryStatus = type({
  "+": "reject",
  kind: "'history'",
  runs: HistoryRunStatus.array().atMostLength(HISTORY_STATUS_PAGE_MAX),
  "next?": HistoryRunId,
}).or(Unauthenticated);
export type HistoryStatus = typeof HistoryStatus.infer;

/**
 * `POST /v2/history-runs/{runId}/{pause|resume|cancel}`. A paused or
 * cancelled run gets no new machine; its running job finishes its current
 * window, then ends. Cancel also cancels the run's queued jobs.
 */
export const HistoryRunParams = type({
  "+": "reject",
  runId: HistoryRunId,
  action: "'pause' | 'resume' | 'cancel'",
});
export const ControlHistoryRun = type({ "+": "reject" });

/** `run_ended`: the run is done or cancelled, so it can no longer be paused or resumed. */
export const ControlHistoryRunResult = type({
  "+": "reject",
  kind: "'updated'",
  state: HistoryRunState,
})
  .or({ "+": "reject", kind: "'run_ended'", state: HistoryRunState })
  .or({ "+": "reject", kind: "'not_found'" })
  .or(Unauthenticated);
export type ControlHistoryRunResult = typeof ControlHistoryRunResult.infer;

export const InvalidHistoryRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidHistoryRequest = typeof InvalidHistoryRequest.infer;
