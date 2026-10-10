import { makeTempDir } from "../../../tests/support/tmp.js";
import { expect, test, vi } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import {
  AdmitSavedUploadContinuation,
  MAX_ADMITTED_CONTINUATION_BYTES,
} from "@telephone/contracts/ingest";
import { GroupService } from "../../packages/control/src/groups.js";
import { createControlHandler } from "../../packages/control/src/http.js";
import { IngestReservationService } from "../../packages/control/src/ingest-reservations.js";
import { createTursoProvider } from "../../packages/control/src/turso.js";
import { openControlDatabase } from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";

function fillJsonToByteLength(
  value: r<Record<string, unknown>>,
  paths: r<readonly string[]>,
  targetBytes: number,
): Record<string, unknown> {
  const result: Record<string, unknown> = structuredClone(value);
  for (const path of paths) setString(result, path, "a");
  const remaining =
    targetBytes - new TextEncoder().encode(JSON.stringify(result)).byteLength;
  if (remaining < 0) throw new Error("Fixture exceeds requested byte length");

  let nullsLeft = Math.floor(remaining / 6);
  for (const path of paths) {
    const count = Math.min(255, nullsLeft);
    const current = getString(result, path);
    setString(result, path, `${current}${"\u0000".repeat(count)}`);
    nullsLeft -= count;
  }
  if (nullsLeft !== 0) throw new Error("Fixture ID capacity is insufficient");

  let asciiLeft = remaining % 6;
  for (const path of paths) {
    const current = getString(result, path);
    const count = Math.min(256 - current.length, asciiLeft);
    setString(result, path, `${current}${"a".repeat(count)}`);
    asciiLeft -= count;
  }
  if (asciiLeft !== 0) throw new Error("Fixture byte adjustment is incomplete");
  return result;
}

function getString(value: r<Record<string, unknown>>, path: string): string {
  const [parentPath, property] = path.includes(".")
    ? [
        path.slice(0, path.lastIndexOf(".")),
        path.slice(path.lastIndexOf(".") + 1),
      ]
    : ["", path];
  const parent = parentPath === "" ? value : value[parentPath];
  if (typeof parent !== "object" || parent === null || Array.isArray(parent))
    throw new Error("Fixture field parent is not an object");
  const field = (parent as Record<string, unknown>)[property];
  if (typeof field !== "string")
    throw new Error("Fixture field is not a string");
  return field;
}

function setString(
  value: wr<Record<string, unknown>>,
  path: string,
  next: string,
): void {
  const [parentPath, property] = path.includes(".")
    ? [
        path.slice(0, path.lastIndexOf(".")),
        path.slice(path.lastIndexOf(".") + 1),
      ]
    : ["", path];
  const parent = parentPath === "" ? value : value[parentPath];
  if (typeof parent !== "object" || parent === null || Array.isArray(parent))
    throw new Error("Fixture field parent is not an object");
  (parent as Record<string, unknown>)[property] = next;
}

test("internal continuation route bounds requests, requires bearer-only auth, and fails closed on invalid results", async () => {
  const directory = await makeTempDir("telephone-continuation-http-");
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  let ingest: IngestReservationService | undefined;
  try {
    await migrateControl(db);
    const origin = "http://localhost:8080";
    const auth = {
      handler: async (_request: r<Request>) =>
        new Response(null, { status: 404 }),
      api: { getSession: async () => null },
    };
    const turso = {
      organization: "synthetic-control-org",
      group: "synthetic-control-group",
      managementToken: "synthetic-management-token",
    };
    const providerRequest = vi.fn(async () => {
      throw new Error("Unexpected synthetic Turso provider request");
    });
    const ownerDatabaseOpen = vi.fn(async () => {
      throw new Error("Unexpected owner database open");
    });
    const workerRequest = vi.fn(async () => {
      throw new Error("Unexpected worker request");
    });
    ingest = new IngestReservationService(
      db,
      createTursoProvider(turso, providerRequest),
      turso,
      "synthetic-ingest-rpc-master-secret-with-32-characters",
      ownerDatabaseOpen,
      workerRequest,
      origin,
    );
    const handle = createControlHandler(auth, db, new GroupService(db), ingest);
    const admitSpy = vi.spyOn(ingest, "admitSavedUploadContinuation");
    admitSpy.mockImplementation(async () => ({
      kind: "reservation_unavailable",
    }));

    const body = {
      kind: "bind_saved_upload",
      grantId: "grant-a",
      socketId: "socket-a",
      frame: {
        version: 1,
        kind: "continue_admitted_batch",
        operationId: "operation-a",
        continuationId: "a".repeat(64),
        batchId: "batch-a",
        bodySha256: "b".repeat(64),
        leaseId: "lease-a",
        leaseGeneration: 3,
      },
      leaseRemainingMs: 30_000,
    };
    const exactBody = fillJsonToByteLength(
      body,
      [
        "grantId",
        "socketId",
        "frame.operationId",
        "frame.batchId",
        "frame.leaseId",
      ],
      MAX_ADMITTED_CONTINUATION_BYTES,
    );
    const exactJson = JSON.stringify(exactBody);
    expect(new TextEncoder().encode(exactJson).byteLength).toBe(
      MAX_ADMITTED_CONTINUATION_BYTES,
    );
    expect(AdmitSavedUploadContinuation.allows(exactBody)).toBe(true);

    const route = (
      payload: string,
      headers: r<Record<string, string>> = {},
    ): Promise<Response> =>
      handle(
        new Request(`${origin}/internal/ingest/continuation`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${"a".repeat(64)}`,
            "content-type": "application/json",
            ...headers,
          },
          body: payload,
        }),
      );

    const missingBearer = await handle(
      new Request(`${origin}/internal/ingest/continuation`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: exactJson,
      }),
    );
    expect(missingBearer.status).toBe(403);
    expect(await missingBearer.json()).toEqual({ kind: "not_authorized" });

    const cookieRequest = await route(exactJson, { cookie: "session=ignored" });
    expect(cookieRequest.status).toBe(403);
    expect(await cookieRequest.json()).toEqual({ kind: "not_authorized" });
    expect(admitSpy).not.toHaveBeenCalled();

    const accepted = await route(exactJson);
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ kind: "reservation_unavailable" });
    expect(accepted.headers.get("cache-control")).toBe("no-store");
    expect(admitSpy).toHaveBeenCalledTimes(1);

    const oversizedBody = fillJsonToByteLength(
      body,
      [
        "grantId",
        "socketId",
        "frame.operationId",
        "frame.batchId",
        "frame.leaseId",
      ],
      MAX_ADMITTED_CONTINUATION_BYTES + 1,
    );
    const oversizedJson = JSON.stringify(oversizedBody);
    expect(new TextEncoder().encode(oversizedJson).byteLength).toBe(4097);
    const oversized = await route(oversizedJson);
    expect(oversized.status).toBe(400);
    expect(await oversized.json()).toEqual({ kind: "invalid_payload" });
    expect(admitSpy).toHaveBeenCalledTimes(1);

    const invalidShape = await route(
      JSON.stringify({ kind: "bind_saved_upload" }),
    );
    expect(invalidShape.status).toBe(409);
    expect(await invalidShape.json()).toEqual({
      kind: "reservation_unavailable",
    });
    expect(admitSpy).toHaveBeenCalledTimes(1);

    const malformedResult = {
      kind: "reservation_unavailable",
      padding: "x".repeat(MAX_ADMITTED_CONTINUATION_BYTES + 1),
    } as const;
    admitSpy.mockImplementation(async () => malformedResult);
    const failClosed = await route(JSON.stringify(body));
    expect(failClosed.status).toBe(409);
    expect(await failClosed.json()).toEqual({
      kind: "reservation_unavailable",
    });
    expect(admitSpy).toHaveBeenCalledTimes(2);
    expect(providerRequest).not.toHaveBeenCalled();
    expect(ownerDatabaseOpen).not.toHaveBeenCalled();
    expect(workerRequest).not.toHaveBeenCalled();
  } finally {
    await ingest?.close();
    await db.destroy();
    rmSync(directory, { recursive: true, force: true });
  }
});
