import { reportEdit } from "@server/api/commit/source-edit-invalidate";
import { createSourceChangeQueries } from "@server/common/control-db/queries/source-changes";
import { digest } from "@server/common/platform/digest";
import { createLogger } from "@server/common/platform/logger";
import {
  CHAT,
  TENANT,
  type CommitFixture,
  type windowOf,
} from "./commit-fixture";

// Edit reports (P2-13) against `makeCommitFixture`, as the source-changes route
// makes them: the device holding the chat's upload lock, with or without a
// group that funds the chat.

type Window = ReturnType<typeof windowOf>;
const DEVICE = "device-1";
const signal = new AbortController().signal;

/** The fixture's device holds the chat's upload lock at generation 1. */
export async function holdLock(fixture: CommitFixture) {
  await fixture.control.run(
    fixture.control.db.insertInto("upload_locks").values({
      tenant_id: TENANT,
      chat_key: CHAT,
      device_id: DEVICE,
      generation: 1,
      expires_at: Number.MAX_SAFE_INTEGER,
    }),
  );
}

/** The seeded group, entitled, with the owner as a member and the chat assigned: it funds the chat. */
export async function fund(fixture: CommitFixture) {
  const { control } = fixture;
  await control.batch([
    control.db
      .insertInto("group_members")
      .values({ group_id: "group-1", tenant_id: TENANT, joined_at: 1 }),
    control.db.insertInto("entitlements").values({
      group_id: "group-1",
      grant_id: "grant-1",
      active: 1,
      activated_at: 1,
    }),
    control.db.insertInto("group_assignments").values({
      id: "assignment-1",
      group_id: "group-1",
      owner_tenant_id: TENANT,
      mode: "chat",
      chat_key: CHAT,
      created_at: 1,
    }),
  ]);
}

/**
 * Reports an edit of `window`'s message as the route does: the edit's rules,
 * its `source_change` job when funded (cancelling older queued edits), and
 * its invalidations. Returns the device's answer.
 */
export function reportEditOf(
  fixture: CommitFixture,
  window: r<Window>,
  edit: r<{
    sourceMessageId: string;
    revision: string;
    revisionOrder: number;
    digest: string;
  }>,
) {
  const queries = createSourceChangeQueries(fixture.control);
  const prepared = fixture.jobs.prepare({
    kind: "source_change",
    idempotencyKey: `source_change:${digest("edit", edit)}`,
    priority: 0,
    payload: {
      tenantId: TENANT,
      ...window,
      ...edit,
      uploadLockGeneration: 0,
    },
  });
  return reportEdit(
    {
      pool: fixture.deps.pool,
      jobs: fixture.jobs,
      clock: fixture.clock,
      logger: createLogger({ service: "test", strict: true, sink: () => {} }),
      applyOutboxPriority: 0,
      schemaWait: fixture.deps.schemaWait,
    },
    fixture.control,
    { tenantId: TENANT, edit: { chatKey: CHAT, ...edit } },
    () =>
      queries.enqueue(
        {
          prepared,
          deviceId: DEVICE,
          messages: window.messageCount,
          now: fixture.clock.now(),
        },
        signal,
      ),
    signal,
  );
}

/** The state of each `source_change` job, oldest first. */
export async function editJobs(fixture: CommitFixture) {
  return fixture.control.db
    .selectFrom("jobs")
    .select(["id", "state"])
    .where("kind", "=", "source_change")
    .orderBy("created_at")
    .orderBy("id")
    .execute();
}
