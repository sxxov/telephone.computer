import { expect, test } from "bun:test";

import {
  createTursoProvider,
  type TursoRequest,
} from "../../packages/control/src/turso.js";

test("Turso adapter uses exact fixed management endpoints and keeps the SQL token transient", async () => {
  const calls: { url: string; options: RequestInit }[] = [];
  const request: TursoRequest = async (
    url: r<string>,
    options: re<RequestInit>,
  ) => {
    calls.push({ url, options });
    if (url.endsWith("/auth/tokens?expiration=15m&authorization=full-access")) {
      return Response.json({ jwt: "sql-secret" });
    }
    if (options?.method === "POST") {
      return Response.json({
        database: {
          DbId: "db-1",
          Hostname: "tenant-one-org.turso.io",
          Name: "tenant-one",
        },
      });
    }
    return Response.json({
      database: {
        DbId: "db-1",
        Hostname: "tenant-one-org.turso.io",
        Name: "tenant-one",
        group: "default",
      },
    });
  };
  const provider = createTursoProvider(
    {
      organization: "org",
      group: "default",
      managementToken: "management-secret",
    },
    request,
  );

  expect(await provider.inspect("tenant-one")).toEqual({
    id: "db-1",
    hostname: "tenant-one-org.turso.io",
    name: "tenant-one",
    group: "default",
  });
  expect(await provider.create("tenant-one")).toEqual({
    id: "db-1",
    hostname: "tenant-one-org.turso.io",
    name: "tenant-one",
  });
  expect(await provider.mint("tenant-one")).toBe("sql-secret");
  expect(calls.map((call: r<(typeof calls)[number]>) => call.url)).toEqual([
    "https://api.turso.tech/v1/organizations/org/databases/tenant-one",
    "https://api.turso.tech/v1/organizations/org/databases",
    "https://api.turso.tech/v1/organizations/org/databases/tenant-one/auth/tokens?expiration=15m&authorization=full-access",
  ]);
  expect(calls[1]?.options.body).toBe(
    '{"name":"tenant-one","group":"default"}',
  );
  expect(
    calls.every(
      (call: r<(typeof calls)[number]>) => call.options.redirect === "error",
    ),
  ).toBe(true);
  expect(
    calls.every(
      (call: r<(typeof calls)[number]>) => call.options.cache === "no-store",
    ),
  ).toBe(true);
  expect(calls[0]?.options.headers).toEqual({
    Authorization: "Bearer management-secret",
  });
});

test("Turso adapter distinguishes absent and colliding resources without leaking responses", async () => {
  const provider = createTursoProvider(
    {
      organization: "org",
      group: "default",
      managementToken: "management-secret",
    },
    async (_input: r<string>, options: re<RequestInit>) =>
      options?.method === "POST"
        ? new Response("collision", { status: 409 })
        : new Response("absent", { status: 404 }),
  );
  expect(await provider.inspect("tenant-one")).toBeNull();
  expect(await provider.create("tenant-one")).toBe("already_exists");
  expect(provider.inspect("../../other")).rejects.toThrow();

  const failed = createTursoProvider(
    {
      organization: "org",
      group: "default",
      managementToken: "management-secret",
    },
    async () => new Response("provider-sensitive-detail", { status: 403 }),
  );
  expect(failed.inspect("tenant-one")).rejects.toThrow(
    "Turso database inspection failed",
  );
});
