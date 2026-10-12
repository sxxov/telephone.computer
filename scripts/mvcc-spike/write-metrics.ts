import type { ControlDb } from "@server/common/control-db/client";
import { isBusy } from "@server/common/platform/sqlite";
import { createSeededJobRandom } from "../../tests/support/job-fixture";

export type WriteMetrics = {
  attempts: number;
  conflicts: number;
  backoffMs: number;
};
type RetryOptions = NonNullable<Parameters<ControlDb["withWriteRetry"]>[2]>;

export function measureControlWrites(
  control: ControlDb,
  counters: wr<WriteMetrics>,
  seed: number,
): ControlDb {
  const random = createSeededJobRandom(seed);
  return {
    get db() {
      return control.db;
    },
    run: control.run.bind(control),
    batch: control.batch.bind(control),
    close: control.close.bind(control),
    withWriteRetry<T>(
      work: r<() => Promise<T>>,
      signal: AbortSignal,
      options: r<RetryOptions> = {},
    ) {
      return control.withWriteRetry(
        async () => {
          counters.attempts++;
          try {
            return await work();
          } catch (error) {
            if (isBusy(error)) counters.conflicts++;
            throw error;
          }
        },
        signal,
        {
          ...options,
          random: options.random ?? random,
          sleep: async (ms: number, pending: r<AbortSignal>) => {
            pending.throwIfAborted();
            counters.backoffMs += ms;
            await new Promise<void>((resolve: r<() => void>) => {
              setImmediate(resolve);
            });
            pending.throwIfAborted();
          },
        },
      );
    },
  };
}
