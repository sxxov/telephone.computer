import { expect, test } from "bun:test";
import { makeTursoProviderFixture } from "../../../support/turso-provider-fixture";

test("hosted pool mints finite access-specific tokens on open, renewal and restart", async () => {
  const fixture = await makeTursoProviderFixture();
  const signal = AbortSignal.timeout(5000);
  let pool = fixture.makePool();
  try {
    await pool.migrate("tenant-1", 1, signal);
    const read = await pool.read("tenant-1", signal, async (db) =>
      db.selectFrom("schema_migrations").select("version").execute(),
    );
    expect(read).toEqual({ kind: "ready", value: [{ version: 1 }] });
    const write = await pool.write("tenant-1", signal, async (db) =>
      db.selectFrom("schema_migrations").select("version").execute(),
    );
    expect(write).toEqual({ kind: "ready", value: [{ version: 1 }] });
    const before = fixture.fake.requests.filter(
      (request) => request.step === "mint",
    ).length;
    fixture.clock.advance(60_000);
    await pool.read("tenant-1", signal, async () => undefined);
    expect(
      fixture.fake.requests.filter((request) => request.step === "mint"),
    ).toHaveLength(before + 1);
    await pool.close();
    pool = fixture.makePool();
    await pool.read("tenant-1", signal, async () => undefined);
    const mint = fixture.fake.requests.filter(
      (request) => request.step === "mint",
    );
    expect(mint).toHaveLength(before + 2);
    expect(mint.map((request) => request.authorization)).toContain("read-only");
    expect(mint.map((request) => request.authorization)).toContain(
      "full-access",
    );
    expect(mint.every((request) => request.expiration === "2m")).toBe(true);
    const connection = await fixture.remote.resolve("tenant-1", "read");
    expect(connection.expiresAt).toBe(fixture.clock.now() + 120_000);
    expect(connection.url).toBe(`libsql://${fixture.hostname}`);
    expect(fixture.lines.join("")).not.toContain("synthetic-token-");
    expect(fixture.lines.join("")).not.toContain("synthetic-management-token");
  } finally {
    await fixture.cleanup();
  }
});
