import type { ControlDb } from "@server/common/control-db/client";
import {
  prepareEnqueue,
  readEnqueueResult,
} from "@server/common/control-db/queries/jobs";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { AppError } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import { sql, type CompiledQuery } from "kysely";
import type { AuthEmail, EnqueueEmail } from "./auth";

type EmailJobs = Pick<
  ReturnType<typeof createJobLifecycle>,
  "enqueue" | "prepare" | "notifyEnqueued"
>;

export function createAuthEmailJobs(
  control: ControlDb,
  jobs: r<EmailJobs>,
): EnqueueEmail {
  const input = (email: r<AuthEmail>) => ({
    kind: "send_email" as const,
    idempotencyKey: uuidv7(),
    priority: 0,
    payload: email,
  });
  return async (email, signal, transaction) => {
    if (transaction === undefined) {
      const result = await jobs.enqueue(input(email), signal);
      if (result.kind === "capacity_exhausted")
        throw new AppError("email_queue_full", {});
      return undefined;
    }
    // The sign-up transaction is open: the job commits with the account or not at all.
    const prepared = jobs.prepare(input(email));
    const [insert, read] = prepareEnqueue(control, prepared, sql<boolean>`1`);
    // Both statements return only the declared TEXT id columns; Kysely types them unknown.
    const rows = async (query: r<CompiledQuery>) => ({
      // Kysely reads the compiled query without writing it.
      rows: (await transaction.executeQuery(query as CompiledQuery))
        .rows as Record<string, unknown>[],
    });
    const result = readEnqueueResult(prepared, [
      await rows(insert!),
      await rows(read!),
    ]);
    if (result.kind === "capacity_exhausted")
      throw new AppError("email_queue_full", {});
    return () => jobs.notifyEnqueued(prepared, result);
  };
}
