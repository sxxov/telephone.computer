import type { TursoPlatform } from "@server/common/tenant-db/turso-provider";
import {
  createFileTenantDbEraser,
  createTursoTenantDbEraser,
} from "@server/common/tenant-db/eraser";
import { tenantDbFile } from "@server/common/tenant-db/provider";
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { makeTempDir } from "../../../support/tmp";

const SIGNAL = new AbortController().signal;

test("the file eraser removes a tenant's database with its side files, and only that tenant's", async () => {
  const root = await makeTempDir("telephone-computer-eraser-");
  const mine = tenantDbFile(root, "tenant/one");
  const theirs = tenantDbFile(root, "tenant-two");
  await Promise.all(
    [mine, `${mine}-wal`, `${mine}-shm`, theirs].map((file) =>
      writeFile(file, "x"),
    ),
  );
  const eraser = createFileTenantDbEraser(root);
  expect(await eraser.erase("tenant/one", SIGNAL)).toEqual({ kind: "erased" });
  expect(
    [mine, `${mine}-wal`, `${mine}-shm`].some((file) => existsSync(file)),
  ).toBe(false);
  expect(existsSync(theirs)).toBe(true);
  // Erasing again, or a tenant that never had a database, finds nothing.
  expect(await eraser.erase("tenant/one", SIGNAL)).toEqual({ kind: "missing" });
  expect(await eraser.erase("never", SIGNAL)).toEqual({ kind: "missing" });
});

test("the Turso eraser deletes the recorded database by name and treats a tenant with none as erased", async () => {
  const deleted: string[] = [];
  const platform = {
    delete: (name: string) => {
      deleted.push(name);
      return Promise.resolve(
        name === "t-gone"
          ? { kind: "missing" as const }
          : { kind: "deleted" as const },
      );
    },
  } as unknown as TursoPlatform;
  const names = new Map([
    ["tenant-a", "t-a"],
    ["tenant-gone", "t-gone"],
  ]);
  const eraser = createTursoTenantDbEraser(platform, (tenantId) =>
    Promise.resolve(names.get(tenantId) ?? null),
  );
  expect(await eraser.erase("tenant-a", SIGNAL)).toEqual({ kind: "erased" });
  expect(await eraser.erase("tenant-gone", SIGNAL)).toEqual({
    kind: "missing",
  });
  expect(await eraser.erase("tenant-none", SIGNAL)).toEqual({
    kind: "missing",
  });
  expect(deleted).toEqual(["t-a", "t-gone"]);
});
