import { Me } from "@common/contracts/http/me";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { makeAuthRecoveryApi } from "../../support/auth-recovery-api";
import { GROUP_PASSWORD } from "../../support/groups-fixture";

test("HTTPS auth refreshes handler and session after separate native control recoveries", async () => {
  const api = await makeAuthRecoveryApi();
  const email = "group-user-0@example.test";
  try {
    expect(await api.recover()).toEqual({
      attempts: 2,
      replaced: true,
      epoch: 1,
    });
    expect(
      (
        await api.request("/api/auth/sign-in/email", {
          email,
          password: GROUP_PASSWORD,
        })
      ).status,
    ).toBe(200);
    expect(await api.recover()).toEqual({
      attempts: 2,
      replaced: true,
      epoch: 2,
    });
    const response = await api.request("/v2/me");
    expect(response.status).toBe(200);
    const me = parseResponse(Me, await response.json());
    if (me instanceof type.errors || "kind" in me)
      throw new Error("Invalid Me response");
    expect(me.userId).toBe("group-user-0");
    expect(me.email === email).toBe(true);
    expect(me.emailVerified).toBe(true);
    expect(
      api.lines.filter(
        (line) =>
          line.includes('"event":"sqlite.write_retry"') &&
          line.includes('"code":"SQLITE_BUSY"'),
      ),
    ).toHaveLength(2);
    const refreshes = api.lines
      .filter((line) => line.includes('"event":"auth.database_refreshed"'))
      .map((line) =>
        type({
          level: "'info'",
          service: "'api'",
          event: "'auth.database_refreshed'",
          "+": "reject",
        }).assert(JSON.parse(line)),
      );
    expect(refreshes).toEqual([
      { level: "info", service: "api", event: "auth.database_refreshed" },
      { level: "info", service: "api", event: "auth.database_refreshed" },
    ]);
    expect(
      api.lines.some(
        (line) => line.includes(email) || line.includes(GROUP_PASSWORD),
      ),
    ).toBe(false);
  } finally {
    await api.cleanup();
  }
}, 10000);
