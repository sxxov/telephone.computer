import { ChangesResult } from "@common/contracts/http/changes";
import { HistoryPaused } from "@common/contracts/http/errors";
import { IssueStreamTicketResult } from "@common/contracts/http/stream";
import { ReadSpaceUsageResult } from "@common/contracts/http/usage";
import { parseResponse } from "@common/contracts/parse-response";
import {
  calendarMonth,
  settle,
} from "@server/common/control-db/queries/space-usage";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { deviceWindows, startRun } from "../../support/history-device";
import { holdUploadLock } from "../../support/window-streams";
import {
  fakeMachines,
  startWorkerApi,
  type WorkerApi,
} from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  registerDevice,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";

// A Space's history pause through the HTTP API (BP-04, C134): history spends the gift plus its share of the period's
// messages, then the Space's history is paused: a new run and a queued history job's stream ticket answer
// `history_paused` with Retry-After until the period ends, live windows go on, the owner's continue and a member's
// resume end it, a member's pause is their own, and the member's change feed tells the devices.

const CHAT = chatKeyOf(SYNTHETIC_CHAT);
/** The harness clock starts in January 1970, so the period ends at the start of February. */
const PERIOD_END = Date.UTC(1970, 1, 1);
type Session = Awaited<ReturnType<WorkerApi["session"]>>;

function startApi() {
  return startWorkerApi({
    machines: fakeMachines,
    // One machine, taken by a live window below: the history job then waits in the queue for the Space and for a machine.
    maxMachines: 1,
    workerLeaseMs: 3_600_000,
    deviceConnectTimeoutMs: 60_000,
  });
}

async function ask(
  session: Session,
  path: string,
  body?: r<Record<string, unknown>>,
) {
  const response = await session(path, body);
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
    body: (await response.json()) as unknown,
  };
}

function usageAt(groupId: string) {
  return `/v2/groups/${groupId}/usage`;
}

async function usageOf(session: Session, groupId: string) {
  const answer = await ask(session, usageAt(groupId));
  const body = parseResponse(ReadSpaceUsageResult, answer.body);
  if (body instanceof type.errors || body.kind === "unsupported")
    throw new Error(`Not a usage answer (${answer.status})`);
  return { status: answer.status, body };
}

function control(session: Session, groupId: string, action: string) {
  return ask(session, `/v2/groups/${groupId}/history/${action}`, {});
}

function historyOf(answer: r<{ body: unknown }>) {
  const body = parseResponse(HistoryPaused, answer.body);
  if (body instanceof type.errors || body.kind === "unsupported")
    throw new Error("Not a history pause");
  return body;
}

async function ticket(session: Session, jobId: string) {
  const answer = await ask(session, `/v2/jobs/${jobId}/stream-ticket`, {});
  const body = parseResponse(IssueStreamTicketResult, answer.body);
  if (body instanceof type.errors || body.kind === "unsupported")
    throw new Error(`Not a ticket answer (${answer.status})`);
  return { status: answer.status, retryAfter: answer.retryAfter, body };
}

/** What the member's device reads of the change feed from the start. */
async function usageEntries(session: Session) {
  const answer = await ask(session, "/v2/changes?after=0");
  const page = parseResponse(ChangesResult, answer.body);
  if (page instanceof type.errors || page.kind !== "changes")
    throw new Error("Not a change page");
  return page.items.filter((item) => item.kind === "group_usage");
}

const untilPeriodEnd = (api: r<Pick<WorkerApi, "clock">>) =>
  String(Math.ceil((PERIOD_END - api.clock.now()) / 1000));

test("history pauses itself at the gift and its share of the quota and the Space continues it, a member pauses their own and resumes, and live windows go on throughout", async () => {
  const api = await startApi();
  try {
    const session = await api.session();
    await registerDevice(session, "pause-phone");
    await holdUploadLock(session, CHAT);
    const groupId = api.groupId;
    // Ten messages a month: history's share is five. A strange user reads nothing of the Space.
    await api.control.run(
      sql`UPDATE entitlements SET monthly_messages = 10 WHERE group_id = ${groupId}`,
    );
    const member = await api.session(1);
    const stranger = await api.session(2);
    expect(await ask(stranger, usageAt(groupId))).toMatchObject({
      status: 403,
      body: { kind: "not_authorized" },
    });
    expect(await control(stranger, groupId, "pause")).toMatchObject({
      status: 403,
    });
    // A member reads the usage and may pause their own history, but not continue the Space's.
    expect(await usageOf(member, groupId)).toMatchObject({
      body: { kind: "usage", canContinue: false },
    });
    expect(await control(member, groupId, "continue")).toMatchObject({
      status: 403,
      body: { kind: "not_authorized" },
    });

    const { chatKey: liveChat, ...first } = windowDescriptor(
      syntheticEvents(3, 500),
      500,
    );
    expect(
      await ask(session, `/v2/chats/${liveChat}/windows`, first),
    ).toMatchObject({ status: 201, body: { kind: "enqueued" } });
    await api.until(
      async () =>
        (
          await api.control.db
            .selectFrom("worker_machines")
            .select("machine_id")
            .where("state", "in", ["assigned", "running"])
            .execute()
        ).length === 1,
    );
    // A run of nine messages takes the five history may have; its job has no machine (the live window has it).
    const started = await startRun(session, deviceWindows(3, 3, 1), {
      discovered: 9,
      fetched: 9,
    });
    if (started.result.kind !== "created") throw new Error("run not created");
    const { runId } = started.result;
    const jobId = started.result.jobs[0]!.jobId;
    expect(await ticket(session, jobId)).toMatchObject({
      status: 503,
      body: { kind: "queued" },
    });
    expect(await usageOf(session, groupId)).toMatchObject({
      status: 200,
      body: {
        kind: "usage",
        historyState: "running",
        quota: 10,
        canContinue: true,
      },
    });

    // Two windows commit: six messages, past history's five (the third window waits).
    const month = calendarMonth(api.clock.now());
    for (const index of [0, 1])
      await api.control.batch(
        settle({
          owner: runId,
          jobId,
          windowKey: `window-${index}`,
          group: groupId,
          history: true,
          messages: 3,
          month,
          now: api.clock.now(),
        }),
      );
    expect(await usageOf(session, groupId)).toMatchObject({
      body: {
        historyState: "auto_paused",
        historyUsed: 6,
        historyLimit: 5,
        quotaLeft: 4,
        liveUsed: 0,
      },
    });
    expect(await usageEntries(session)).toEqual([
      { kind: "group_usage", groupId },
    ]);
    // The queued job waits for the Space, not for a machine: 409 with the period's end, once.
    const waiting = await ticket(session, jobId);
    expect(waiting).toMatchObject({
      status: 409,
      retryAfter: untilPeriodEnd(api),
      body: {
        kind: "history_paused",
        reason: "auto",
        resetsAt: new Date(PERIOD_END).toISOString(),
      },
    });
    // A new run is refused the same way, and nothing is created.
    const refused = await ask(
      session,
      `/v2/chats/${CHAT}/history-runs`,
      (() => {
        const [window] = deviceWindows(1, 3, 100);
        const { chatKey: _chat, ...descriptor } = window!.descriptor;
        return { windows: [descriptor], discovered: 3, fetched: 3 };
      })(),
    );
    expect(refused).toMatchObject({
      status: 409,
      retryAfter: untilPeriodEnd(api),
    });
    expect(historyOf(refused)).toEqual({
      kind: "history_paused",
      reason: "auto",
      resetsAt: new Date(PERIOD_END).toISOString(),
    });
    expect(
      await api.control.db.selectFrom("history_runs").select("id").execute(),
    ).toHaveLength(1);
    // Live windows keep the rest of the quota.
    const { chatKey, ...live } = windowDescriptor(syntheticEvents(3, 700), 700);
    expect(
      await ask(session, `/v2/chats/${chatKey}/windows`, live),
    ).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });

    // The owner continues: history may use the rest of the period.
    expect(await control(session, groupId, "continue")).toMatchObject({
      status: 200,
      body: {
        kind: "usage",
        historyState: "running",
        continued: true,
        historyLimit: 10,
      },
    });
    expect(await ticket(session, jobId)).toMatchObject({
      status: 503,
      body: { kind: "queued" },
    });

    // The member pauses their own history: the job and new runs wait, and said again changes nothing.
    expect(await control(session, groupId, "pause")).toMatchObject({
      status: 200,
      body: { kind: "usage", historyState: "manual_paused" },
    });
    expect(await ticket(session, jobId)).toMatchObject({
      status: 409,
      body: { kind: "history_paused", reason: "manual" },
    });
    expect(await control(session, groupId, "pause")).toMatchObject({
      status: 200,
    });
    expect(await usageOf(session, groupId)).toMatchObject({
      body: { historyState: "manual_paused" },
    });
    expect(await control(session, groupId, "resume")).toMatchObject({
      status: 200,
      body: { historyState: "running" },
    });
    expect(await ticket(session, jobId)).toMatchObject({ status: 503 });

    // An unknown action, and a body the route does not take, are invalid requests.
    expect(await control(session, groupId, "explode")).toMatchObject({
      status: 400,
    });
    expect(
      await ask(session, `/v2/groups/${groupId}/history/pause`, {
        stray: true,
      }),
    ).toMatchObject({ status: 400 });
    // The refusal is logged at the boundary by what the route answered.
    expect(
      api.lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .some(
          (line) =>
            line.event === "history.start" && line.state === "history_paused",
        ),
    ).toBe(true);
  } finally {
    await api.cleanup();
  }
}, 30_000);
