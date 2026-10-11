import { openControlDb } from "@server/common/control-db/client";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { sql } from "kysely";
import { readLines } from "./api-process";
import { createManualClock } from "./clock";

const options = type({ url: "string", writer: "string.integer.parse" }).assert({
  url: process.argv[2],
  writer: process.argv[3],
});
const logger = createLogger({ service: "test", strict: true });
const start = Promise.withResolvers<void>();
const clock = createManualClock();
let seed = options.writer + 1;

try {
  const control = await openControlDb({ url: options.url, logger });
  try {
    void readLines(Bun.stdin.stream(), (line) => {
      if (line !== "start") throw new Error("Unknown control writer command");
      start.resolve();
    }).catch((error: unknown) => start.reject(error));
    logger.info("db.writer_ready", { count: options.writer });
    await start.promise;
    for (let iteration = 0; iteration < 200; iteration++) {
      await control.withWriteRetry(
        () =>
          control.batch([
            iteration % 2 === 0
              ? control.db
                  .updateTable("groups")
                  .set({ access_epoch: sql`access_epoch + 1` })
                  .where("id", "=", "group-1")
              : control.db.insertInto("pilot_grants").values({
                  id: `writer-${options.writer}-${iteration}`,
                  tenant_id: `writer-${options.writer}`,
                  issued_at: iteration,
                  consumed_group_id: null,
                }),
          ]),
        new AbortController().signal,
        {
          random: () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
          },
          sleep: async (ms: number, signal: r<AbortSignal>) => {
            signal.throwIfAborted();
            clock.advance(ms);
            await new Promise<void>((resolve: r<() => void>) => {
              setImmediate(resolve);
            });
            signal.throwIfAborted();
          },
        },
      );
    }
    logger.info("db.writer_finished", { count: 200 });
  } finally {
    await control.close();
  }
  process.exit(0);
} catch (error) {
  logger.error("db.writer_failed", errorFields(error));
  process.exit(1);
}
