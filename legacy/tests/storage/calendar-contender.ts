import {
  openTenantDatabase,
  TenantWriter,
  type CommitMemoryInput,
} from "../../packages/storage/src/tenant.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";

const url = Bun.argv[2];
const suffix = Bun.argv[3];
const startAt = Number(Bun.argv[4]);
if (url === undefined || suffix === undefined || !Number.isFinite(startAt)) {
  throw new Error("Calendar contender arguments are required");
}
await Bun.sleep(Math.max(0, startAt - Date.now()));
const db = await openTenantDatabase(url);
const writer = new TenantWriter(db);
try {
  await migrateTenant(db);
  const input: CommitMemoryInput = {
    jobKey: `race-${suffix}`,
    receiptId: `race-receipt-${suffix}`,
    fundingGroupId: "group-a",
    workerFence: 0,
    memory: {
      id: `race-memory-${suffix}`,
      connectionId: "connection-a",
      network: "whatsapp",
      accountId: "account-a",
      realmId: null,
      conversationId: "chat-a",
      content: `Race update ${suffix}`,
      recordedAt: `2026-09-29T00:0${suffix === "a" ? "1" : "2"}:00.000Z`,
      sourceStartAt: "2026-09-28T00:00:00.000Z",
      sourceEndAt: "2026-09-30T00:00:00.000Z",
      extractionVersion: "extract-v1",
    },
    sourceRefIds: ["source-b"],
    supersedesIds: ["memory-a"],
    calendarEntries: [
      {
        id: `race-entry-${suffix}`,
        value: {
          kind: "date",
          previousEntryId: "entry-root",
          fromDate: "2026-10-02",
          toDate: "2026-10-03",
        },
      },
    ],
  };
  const result = await writer.commitMemory(input);
  await writer.close();
  process.exitCode =
    result.kind === "committed"
      ? 0
      : result.kind === "calendar_head_conflict"
        ? 2
        : 3;
} finally {
  await writer.close();
}
