import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { sql } from "kysely";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { createManualClock } from "../../tests/support/clock";
import { createSeededJobRandom } from "../../tests/support/job-fixture";
import { openTursoControlDb } from "./turso-client";
import { describeError } from "./report";
import { type ProbeEvent } from "./process-probe";
import {
  MVCC_BATCHES_PER_PROCESS,
  MVCC_BUSY_TIMEOUT_MS,
  MVCC_CLOCK_START_MS,
  MVCC_PROBE_TIMEOUT_MS,
  MVCC_SEED,
} from "./limits";

const input = type({
  url: "string",
  tenantId: "string",
  groupId: "string",
  writer: "string.integer.parse",
}).assert({
  url: process.argv[2],
  tenantId: process.argv[3],
  groupId: process.argv[4],
  writer: process.argv[5],
});
const Start = type({ "+": "reject", kind: "'start'" });
const start = Promise.withResolvers<void>();
process.once("message", (message: unknown) => {
  Start.assert(message);
  start.resolve();
});
const clock = createManualClock(MVCC_CLOCK_START_MS);
const signal = AbortSignal.timeout(MVCC_PROBE_TIMEOUT_MS);
const logger = createLogger({ service: "test", strict: true });
const random = createSeededJobRandom(MVCC_SEED + input.writer);
let committed = 0;

function send(event: r<ProbeEvent>) {
  const channel = process.send;
  if (channel === undefined) throw new Error("Native probe requires IPC");
  return new Promise<void>(
    (resolve: r<() => void>, reject: r<(error: unknown) => void>) => {
      channel.call(process, event, (error: r<Error> | null) => {
        if (error === null) resolve();
        else reject(error);
      });
    },
  );
}

try {
  const control = await openTursoControlDb(
    {
      path: fileURLToPath(input.url),
      transactionMode: "concurrent",
      busyTimeoutMs: MVCC_BUSY_TIMEOUT_MS,
      logger,
    },
    clock,
  );
  try {
    await send({ event: "ready", writer: input.writer, pid: process.pid });
    await start.promise;
    for (let index = 0; index < MVCC_BATCHES_PER_PROCESS; index++) {
      await control.withWriteRetry(
        () =>
          control.batch([
            control.db
              .updateTable("groups")
              .set({ access_epoch: sql`access_epoch + 1` })
              .where("id", "=", input.groupId),
            control.db.insertInto("pilot_grants").values({
              id: `native-probe-${input.writer}-${index}`,
              tenant_id: input.tenantId,
              issued_at: clock.now(),
              consumed_group_id: null,
            }),
          ]),
        signal,
        {
          random,
          sleep: async (_ms: number, pending: r<AbortSignal>) => {
            pending.throwIfAborted();
            await new Promise<void>((resolve: r<() => void>) => {
              setImmediate(resolve);
            });
            pending.throwIfAborted();
          },
        },
      );
      committed++;
    }
  } finally {
    await control.close();
  }
  await send({ event: "complete", writer: input.writer, count: committed });
  process.exit(0);
} catch (error) {
  await send({
    event: "failure",
    writer: input.writer,
    count: committed,
    error: describeError(error),
  });
  logger.error("db.native_probe_failed", errorFields(error));
  process.exit(1);
}
