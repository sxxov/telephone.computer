import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { takeAuthNonce } from "@server/common/control-db/queries/auth-nonces";
import { expect, test } from "bun:test";
import { makeControlDb } from "../../../support/control-db-fixture";

const POLICY = { ttlMs: 360_000, purgeLimit: 20 };
const signal = new AbortController().signal;

const take = (control: ControlDb, nonce: string, now: number) =>
  takeAuthNonce(control, nonce, now, POLICY, signal);

async function stored(control: ControlDb) {
  const rows = await control.db
    .selectFrom("auth_nonces")
    .select("expires_at")
    .orderBy("expires_at")
    .execute();
  return rows.map((row) => row.expires_at);
}

test("a nonce is taken once, and each distinct nonce is taken on its own", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    expect(await take(fixture.control, "nonce-aaaaaaaaaaaaaaaa", 1000)).toBe(
      true,
    );
    expect(await take(fixture.control, "nonce-aaaaaaaaaaaaaaaa", 1001)).toBe(
      false,
    );
    expect(await take(fixture.control, "nonce-bbbbbbbbbbbbbbbb", 1002)).toBe(
      true,
    );
    expect(await stored(fixture.control)).toEqual([361_000, 361_002]);
    // Only the digest is stored: the nonce is never in the table.
    const rows = await fixture.control.db
      .selectFrom("auth_nonces")
      .select("nonce_digest")
      .execute();
    expect(rows.some((row) => row.nonce_digest.includes("nonce-"))).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

test("two replicas racing on one nonce see exactly one winner, and the nonce stays taken after both restart", async () => {
  const fixture = await makeControlDb();
  const replicas: ControlDb[] = [];
  try {
    await migrateControlDb(fixture.control.db);
    for (let index = 0; index < 2; index += 1)
      replicas.push(
        await openControlDb({ url: fixture.url, logger: fixture.logger }),
      );
    const answers = await Promise.all(
      Array.from({ length: 40 }, (_, index) =>
        take(replicas[index % 2]!, "contended-nonce-0123456", 1000),
      ),
    );
    expect(answers.filter(Boolean)).toHaveLength(1);
    await Promise.all(replicas.map((replica) => replica.close()));
    replicas.length = 0;
    const restarted = await openControlDb({
      url: fixture.url,
      logger: fixture.logger,
    });
    replicas.push(restarted);
    expect(await take(restarted, "contended-nonce-0123456", 2000)).toBe(false);
  } finally {
    await Promise.all(replicas.map((replica) => replica.close()));
    await fixture.cleanup();
  }
});

test("an expired nonce is purged in bounded pages when another is taken, so the table follows the live nonces", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    for (let index = 0; index < 30; index += 1)
      expect(
        await take(
          fixture.control,
          `old-nonce-${String(index).padStart(14, "0")}`,
          1000 + index,
        ),
      ).toBe(true);
    expect(await stored(fixture.control)).toHaveLength(30);
    // Past every expiry, one take purges at most the page limit and adds its own row.
    const later = 1000 + POLICY.ttlMs + 100;
    expect(await take(fixture.control, "new-nonce-00000000000", later)).toBe(
      true,
    );
    expect(await stored(fixture.control)).toHaveLength(
      30 - POLICY.purgeLimit + 1,
    );
    expect(await take(fixture.control, "new-nonce-00000000001", later)).toBe(
      true,
    );
    // The second take purges the ten left and adds its own.
    expect(await stored(fixture.control)).toHaveLength(2);
    // A nonce whose record expired may be taken again: a token that carried it is past its age by then.
    expect(await take(fixture.control, "old-nonce-00000000000000", later)).toBe(
      true,
    );
  } finally {
    await fixture.cleanup();
  }
});
