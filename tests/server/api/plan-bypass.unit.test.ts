import { WhatsAppPhoneNumber } from "@common/contracts/connector";
import { PlanBypass } from "@common/contracts/http/billing";
import { Env } from "@server/api/env";
import { parseBypassPhones } from "@server/api/billing/bypass-phones";
import { createPlanBypass } from "@server/api/billing/plan-bypass";
import { stagingBypassOf } from "@server/api/billing/staging-bypass";
import { STAGING_BYPASS_PHONES_MAX } from "@server/api/limits";
import { loadEnv } from "@server/common/platform/env";
import { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { describe, expect, test } from "bun:test";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";

// The staging plan bypass (C150): the allowlist's format, where it may exist, and what an answer reveals.
const LISTED = "+6591234567";
const OTHER = "+14155550100";

const required = {
  ...AUTH_TEST_ENV,
  PORT: "0",
  PRIVATE_PORT: "0",
  MIN_APP_VERSION: "1.2.3",
  SHUTDOWN_GRACE_MS: "1000",
  CONTROL_DB_URL: "file:api-test.sqlite",
  TENANT_DB_FILE_ROOT: "tenant-test-root",
};

describe("the allowlist", () => {
  test("reads numbers with their plans, company when none is named", () => {
    expect([
      ...(parseBypassPhones(` ${LISTED}=team , ${OTHER}`) ?? []),
    ]).toEqual([
      [LISTED, "team"],
      [OTHER, "company"],
    ]);
  });

  test.each([
    "",
    "6591234567",
    "+0123456",
    "+65 9123 4567",
    `${LISTED}=enterprise`,
    `${LISTED}=team=team`,
    `${LISTED},${LISTED}`,
    `${LISTED}=team,${LISTED}=company`,
    `${LISTED},`,
  ])("refuses the malformed list %j", (text) => {
    expect(parseBypassPhones(text)).toBeNull();
  });

  test("refuses a list past the limit", () => {
    const phone = (n: number) => `+65${String(90000000 + n)}`;
    const within = Array.from({ length: STAGING_BYPASS_PHONES_MAX }, (_, n) =>
      phone(n),
    );
    expect(parseBypassPhones(within.join(","))?.size).toBe(
      STAGING_BYPASS_PHONES_MAX,
    );
    expect(
      parseBypassPhones(
        [...within, phone(STAGING_BYPASS_PHONES_MAX)].join(","),
      ),
    ).toBeNull();
  });

  test("the request carries one E.164 number and nothing else", () => {
    expect(PlanBypass({ phone: LISTED })).toEqual({ phone: LISTED });
    expect(WhatsAppPhoneNumber(LISTED)).toBe(LISTED);
    for (const body of [
      { phone: "6591234567" },
      { phone: LISTED, extra: 1 },
      {},
    ])
      expect(PlanBypass(body)).toBeInstanceOf(type.errors);
  });
});

describe("where the bypass exists", () => {
  test("staging with a list has it, and gives each number its plan", () => {
    const bypass = stagingBypassOf({
      SENTRY_ENVIRONMENT: "staging",
      STAGING_PLAN_BYPASS_PHONES: `${LISTED}=team,${OTHER}`,
    });
    expect(bypass?.planOf(LISTED)).toBe("team");
    expect(bypass?.planOf(OTHER)).toBe("company");
    expect(bypass?.planOf("+6598765432")).toBeNull();
  });

  test.each(["production", "development", "Staging", "staging-eu"])(
    "%s ignores the list, whatever it holds",
    (environment) => {
      expect(
        stagingBypassOf({
          SENTRY_ENVIRONMENT: environment,
          STAGING_PLAN_BYPASS_PHONES: LISTED,
        }),
      ).toBeNull();
    },
  );

  test("staging without a list has none", () => {
    expect(stagingBypassOf({ SENTRY_ENVIRONMENT: "staging" })).toBeNull();
    expect(
      stagingBypassOf({
        SENTRY_ENVIRONMENT: "staging",
        STAGING_PLAN_BYPASS_PHONES: "",
      }),
    ).toBeNull();
  });

  test("the API does not start with the list set outside staging", () => {
    const withList = { ...required, STAGING_PLAN_BYPASS_PHONES: LISTED };
    expect(Env({ ...withList, SENTRY_ENVIRONMENT: "staging" })).toMatchObject({
      STAGING_PLAN_BYPASS_PHONES: LISTED,
    });
    for (const environment of [undefined, "production", "development"]) {
      const settings =
        environment === undefined
          ? withList
          : { ...withList, SENTRY_ENVIRONMENT: environment };
      expect(Env(settings)).toBeInstanceOf(type.errors);
      expect(() => loadEnv(Env, settings)).toThrow("env_invalid");
    }
    // Without the list, production starts as before.
    expect(
      Env({ ...required, SENTRY_ENVIRONMENT: "production" }),
    ).toMatchObject({ SENTRY_ENVIRONMENT: "production" });
  });

  test("the API does not start with a malformed list, even in staging", () => {
    expect(
      Env({
        ...required,
        SENTRY_ENVIRONMENT: "staging",
        STAGING_PLAN_BYPASS_PHONES: "6591234567",
      }),
    ).toBeInstanceOf(type.errors);
  });
});

describe("the claim", () => {
  const logger = createLogger({ service: "api", sink: () => undefined });
  const signal = new AbortController().signal;

  function grants() {
    const calls: { tenantId: string; plan: string }[] = [];
    return {
      calls,
      ensureUnused: (tenantId: string, plan: string) => {
        calls.push({ tenantId, plan });
        return Promise.resolve({ minted: true });
      },
    };
  }

  test("without a bypass every number is none and nothing is written", async () => {
    const spy = grants();
    const service = createPlanBypass(null, spy, logger);
    expect(await service.claim("u1", { phone: LISTED }, "r1", signal)).toEqual({
      kind: "none",
    });
    expect(spy.calls).toEqual([]);
  });

  test("a listed number is granted its plan; an unlisted one is none, the same answer production gives", async () => {
    const spy = grants();
    const bypass = stagingBypassOf({
      SENTRY_ENVIRONMENT: "staging",
      STAGING_PLAN_BYPASS_PHONES: `${LISTED}=team`,
    });
    const service = createPlanBypass(bypass, spy, logger);
    expect(await service.claim("u1", { phone: LISTED }, "r1", signal)).toEqual({
      kind: "granted",
      plan: "team",
    });
    expect(await service.claim("u2", { phone: OTHER }, "r2", signal)).toEqual({
      kind: "none",
    });
    expect(spy.calls).toEqual([{ tenantId: "u1", plan: "team" }]);
  });
});
