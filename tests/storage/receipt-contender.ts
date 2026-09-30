import {
  openTenantDatabase,
  TenantWriter,
} from "../../packages/storage/src/tenant.js";

async function main(): Promise<void> {
  const [databaseUrl, contenderId, startAt, oldMemoryId] =
    process.argv.slice(2);
  if (
    databaseUrl === undefined ||
    contenderId === undefined ||
    startAt === undefined
  ) {
    throw new Error("Missing receipt contender argument");
  }

  const db = await openTenantDatabase(databaseUrl);
  const writer = new TenantWriter(db);
  try {
    while (Date.now() < Number(startAt)) {
      // Both processes begin their commit after the same barrier.
    }

    const result = await writer.commitMemory({
      jobKey: "job-shared",
      receiptId: `receipt-${contenderId}`,
      fundingGroupId: "paid-group-a",
      workerFence: 0,
      memory: {
        id: `memory-${contenderId}`,
        connectionId: "connection-a",
        network: "whatsapp",
        accountId: "account-a",
        realmId: null,
        conversationId: "conversation-a",
        content: "Synthetic remembered fact",
        recordedAt: "2026-09-28T00:01:00.000Z",
        sourceStartAt: "2026-09-28T00:00:00.000Z",
        sourceEndAt: "2026-09-29T00:00:00.000Z",
        extractionVersion: "synthetic-v1",
      },
      sourceRefIds: ["source-a"],
      supersedesIds: oldMemoryId === undefined ? [] : [oldMemoryId],
      calendarEntries: [],
    });
    await writer.close();
    process.exitCode =
      result.kind === "committed" ? 0 : result.kind === "duplicate" ? 1 : 2;
  } finally {
    await writer.close();
  }
}

await main();
