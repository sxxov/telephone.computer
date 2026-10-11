import { expect, test } from "bun:test";
import { makeTursoPlatformFixture } from "../../support/turso-platform-fixture";

test("real Platform adapter distinguishes absence and collisions and deletes only its requested database", async () => {
  const fixture = makeTursoPlatformFixture();
  const signal = AbortSignal.timeout(5000);
  try {
    expect(await fixture.platform.inspect("owned", signal)).toEqual({
      kind: "missing",
    });
    const created = await fixture.platform.create("owned", signal);
    expect(created.kind).toBe("created");
    expect(await fixture.platform.create("owned", signal)).toEqual({
      kind: "already_exists",
    });
    expect(await fixture.platform.inspect("owned", signal)).toMatchObject({
      kind: "found",
      database: { name: "owned", group: "synthetic-group" },
    });
    fixture.fake.foreign("foreign", "other-group");
    expect(await fixture.platform.delete("owned", signal)).toEqual({
      kind: "deleted",
    });
    expect(await fixture.platform.delete("owned", signal)).toEqual({
      kind: "missing",
    });
    expect([...fixture.fake.databases.keys()]).toEqual(["foreign"]);
    expect(fixture.lines.join("")).not.toContain("synthetic-management-token");
  } finally {
    await fixture.cleanup();
  }
});

test.each(["inspect", "create", "mint", "delete"] as const)(
  "unexpected %s failure remains an exception and a later operation works",
  async (step) => {
    const fixture = makeTursoPlatformFixture();
    const signal = AbortSignal.timeout(5000);
    try {
      await fixture.platform.create("owned", signal);
      const operations = {
        inspect: () => fixture.platform.inspect("owned", signal),
        create: () => fixture.platform.create("second", signal),
        mint: () => fixture.platform.mint("owned", "read", signal),
        delete: () => fixture.platform.delete("owned", signal),
      };
      fixture.fake.failNext(step);
      await expect(operations[step]()).rejects.toMatchObject({
        code: "turso_platform_failed",
      });
      await operations[step]();
      expect(fixture.lines.join("")).toContain("turso.platform_failed");
      expect(fixture.lines.join("")).not.toContain("synthetic-token-");
    } finally {
      await fixture.cleanup();
    }
  },
);
