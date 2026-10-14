import {
  InvalidSourceStatusRequest,
  SourceStatusResult,
} from "@common/contracts/http/source-status";
import { MAX_SOURCE_STATUS_MESSAGES } from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { sourceRefId } from "@server/common/tenant-db/queries/sources";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { type } from "arktype";
import { sql } from "kysely";
import { join } from "node:path";
import { holdUploadLock } from "../../support/window-streams";
import { fakeMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  registerDevice,
} from "../../support/worker-device";

type Session = Awaited<
  ReturnType<Awaited<ReturnType<typeof startWorkerApi>>["session"]>
>;

const chatKey = chatKeyOf(SYNTHETIC_CHAT);
const revision = (sourceMessageId: string, name = "original") => ({
  sourceMessageId,
  revision: name,
});

async function askStatus(
  session: Session,
  body: r<Record<string, unknown>>,
  path = `/v2/chats/${chatKey}/source-status`,
) {
  const response = await session(path, body);
  const json: unknown = await response.json();
  const result = parseResponse(
    SourceStatusResult.or(InvalidSourceStatusRequest),
    json,
  );
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
    result: result instanceof type.errors ? json : result,
  };
}

/** Commits revisions to the owner's file tenant DB as a window commit lists them. */
function commitSources(
  tenantsRoot: string,
  tenantId: string,
  sources: readonly r<{ sourceMessageId: string; revision: string }>[],
  status = "present",
) {
  const tenant = new Database(join(tenantsRoot, `${tenantId}.db`));
  try {
    const insert = tenant.prepare(
      `INSERT INTO source_messages (id, chat_key, source_message_id, revision, sent_at,
        sender_ref, status, content_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const source of sources)
      insert.run(
        sourceRefId(chatKey, source.sourceMessageId, source.revision),
        chatKey,
        source.sourceMessageId,
        source.revision,
        "2026-10-01T00:00:00.000Z",
        "a".repeat(64),
        status,
        "b".repeat(64),
      );
  } finally {
    tenant.close();
  }
}

test("only the chat's lock holder learns which of its source revisions the tenant holds, by ids alone", async () => {
  const api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 3_600_000,
    deviceConnectTimeoutMs: 60_000,
  });
  try {
    const asked = {
      messages: [
        revision("m1"),
        revision("m1", "r-2"),
        revision("m2"),
        revision("m3"),
      ],
    };
    const unregistered = await api.session();
    expect(await askStatus(unregistered, asked)).toMatchObject({
      status: 409,
      result: { kind: "device_registration_required" },
    });
    const holder = await api.session();
    await registerDevice(holder, "status-holder");
    const other = await api.session();
    await registerDevice(other, "status-other");
    expect(await askStatus(holder, asked)).toMatchObject({
      status: 409,
      result: { kind: "upload_lock_required" },
    });
    expect(await holdUploadLock(holder, chatKey)).toBe(1);
    commitSources(api.tenantsRoot, api.tenantId, [revision("m1")]);
    // A delete's tombstone counts: a window carrying the message would be refused.
    commitSources(api.tenantsRoot, api.tenantId, [revision("m3")], "deleted");
    expect(await askStatus(holder, asked)).toEqual({
      status: 200,
      retryAfter: null,
      result: { kind: "status", committed: [true, false, false, true] },
    });
    // Another device of the owner, without the lock, learns nothing.
    expect(await askStatus(other, asked)).toMatchObject({
      status: 409,
      result: { kind: "upload_lock_required" },
    });
    expect(
      api.lines.filter((line) =>
        line.includes('"event":"source.status_read","requestId"'),
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining('"count":2')]));
    // A tenant DB not provisioned yet holds nothing.
    await api.control.run(
      sql`UPDATE tenants SET state = 'pending' WHERE user_id = ${api.tenantId}`,
    );
    expect((await askStatus(holder, asked)).result).toEqual({
      kind: "status",
      committed: [false, false, false, false],
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a source status request is bounded and names ids only", async () => {
  const api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 3_600_000,
    deviceConnectTimeoutMs: 60_000,
  });
  try {
    const holder = await api.session();
    await registerDevice(holder, "status-bounds");
    await holdUploadLock(holder, chatKey);
    const full = Array.from(
      { length: MAX_SOURCE_STATUS_MESSAGES },
      (_, index) => revision(`m${index}`),
    );
    commitSources(api.tenantsRoot, api.tenantId, full.slice(0, 10));
    const answered = await askStatus(holder, { messages: full });
    expect(answered.status).toBe(200);
    expect(answered.result).toEqual({
      kind: "status",
      committed: full.map((_, index) => index < 10),
    });
    for (const body of [
      { messages: [] },
      { messages: [...full, revision("one-more")] },
      { messages: [{ ...revision("m1"), text: "content" }] },
      { messages: [{ ...revision("m1"), digest: "b".repeat(64) }] },
      { messages: [revision("")] },
      { messages: [revision("m".repeat(257))] },
      { messages: [revision("m1")], extra: true },
    ]) {
      const refused = await askStatus(holder, body);
      expect(refused).toMatchObject({
        status: 400,
        result: { kind: "invalid_request" },
      });
    }
    expect(
      await askStatus(
        holder,
        { messages: [revision("m1")] },
        "/v2/chats/not-a-key/source-status",
      ),
    ).toMatchObject({ status: 400, result: { kind: "invalid_request" } });
  } finally {
    await api.cleanup();
  }
}, 30_000);
