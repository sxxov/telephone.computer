import { expect, test, vi } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { ObservedWorkStep } from "@telephone/contracts/observed-work";
import { makeTempDir } from "../../../tests/support/tmp.js";
import { GroupService } from "../../packages/control/src/groups.js";
import { createControlHandler } from "../../packages/control/src/http.js";
import { IngestReservationService } from "../../packages/control/src/ingest-reservations.js";
import { createTursoProvider } from "../../packages/control/src/turso.js";
import { openControlDatabase } from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";

const step = ObservedWorkStep.assert({
  kind: "group_material",
  reservationId: "reservation-a",
  grantId: "grant-a",
  socketId: "socket-a",
  claimId: "claim-a",
  batchId: "batch-a",
  memberIndex: 0,
  digestVersion: 1,
  semanticDigest: "a".repeat(64),
  workKey: "b".repeat(64),
  classificationReceiptId: "c".repeat(64),
});

test("unexpected control handler errors retain their response and log no message text", async () => {
  const directory = await makeTempDir("telephone-http-diagnostics-");
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  let ingest: IngestReservationService | undefined;
  try {
    await migrateControl(db);
    const turso = {
      organization: "synthetic-control-org",
      group: "synthetic-control-group",
      managementToken: "synthetic-management-token",
    };
    const unexpected = async () => {
      throw new Error("Unexpected synthetic transport request");
    };
    ingest = new IngestReservationService(
      db,
      createTursoProvider(turso, unexpected),
      turso,
      "synthetic-ingest-rpc-master-secret-with-32-characters",
      unexpected,
      unexpected,
      "http://localhost:8080",
    );
    const handle = createControlHandler(
      {
        handler: async (_request: r<Request>) =>
          new Response(null, { status: 404 }),
        api: { getSession: async () => null },
      },
      db,
      new GroupService(db),
      ingest,
    );
    const failure = vi
      .spyOn(ingest, "observedWorkStep")
      .mockRejectedValue(new Error("synthetic-private-error-message"));
    const output = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    try {
      const response = await handle(
        new Request("http://localhost:8080/internal/ingest/observed-work", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${"a".repeat(64)}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(step),
        }),
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        kind: "reservation_unavailable",
      });
      expect(failure).toHaveBeenCalledTimes(1);
      expect(output).toHaveBeenCalledTimes(1);
      const line = output.mock.calls[0]?.[0];
      expect(typeof line).toBe("string");
      expect(JSON.parse(String(line))).toEqual({
        level: "error",
        service: "control",
        event: "http.handler_failed",
        errorClass: "Error",
        route: "/internal/ingest",
      });
      expect(String(line)).not.toContain("synthetic-private-error-message");
    } finally {
      output.mockRestore();
      failure.mockRestore();
    }
  } finally {
    await ingest?.close();
    await db.destroy();
    rmSync(directory, { recursive: true, force: true });
  }
});
