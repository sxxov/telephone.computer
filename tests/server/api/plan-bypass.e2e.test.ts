import { PlanBypassResult } from "@common/contracts/http/billing";
import { parseResponse } from "@common/contracts/parse-response";
import { STORE_PLANS } from "@common/contracts/plans";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { spawnBillingApi } from "../../support/billing-api";

// The staging plan bypass (C150) end to end: the API runs as its own process as the staging deployment, and a
// signed-in person whose number is on the allowlist creates a Space with no store purchase. A number that is not
// listed is still asked to pay, and a deployment that is not staging has no bypass whatever the list holds.
const LISTED = "+6591234567";
const SECOND_LISTED = "+14155550100";
const UNLISTED = "+6598765432";
const STAGING = {
  SENTRY_ENVIRONMENT: "staging",
  STAGING_PLAN_BYPASS_PHONES: `${LISTED}=team,${SECOND_LISTED}`,
};

type Fixture = r<Awaited<ReturnType<typeof spawnBillingApi>>>;

async function claim(fixture: Fixture, index: number, phone: string) {
  const response = await fixture.sessions[index]!("/v2/billing/plan-bypass", {
    phone,
  });
  const result = parseResponse(PlanBypassResult, await response.json());
  if (result instanceof type.errors || result.kind === "unsupported")
    throw new Error("Invalid plan bypass answer");
  return { status: response.status, result };
}

const unusedGrants = (fixture: Fixture, tenantId: string) =>
  fixture.api.control.db
    .selectFrom("pilot_grants")
    .select(["plan", "seats", "monthly_messages", "source"])
    .where("tenant_id", "=", tenantId)
    .where("consumed_group_id", "is", null)
    .execute();

test("staging: a listed number creates Spaces of its plan with no purchase, and an unlisted number is still asked to pay", async () => {
  const fixture = await spawnBillingApi({ stores: false, env: STAGING });
  try {
    const [listed, other] = fixture.userIds as [string, string];

    // No claim, no grant: creating a Space needs a plan, as for everyone.
    expect((await fixture.createSpace(0)).status).toBe(403);
    expect(await unusedGrants(fixture, listed)).toEqual([]);

    // The listed number is granted its plan; asking again leaves one unused grant, not two.
    expect(await claim(fixture, 0, LISTED)).toEqual({
      status: 200,
      result: { kind: "granted", plan: "team" },
    });
    expect(await claim(fixture, 0, LISTED)).toMatchObject({
      result: { kind: "granted", plan: "team" },
    });
    expect(await unusedGrants(fixture, listed)).toEqual([
      {
        plan: "team",
        seats: STORE_PLANS.team.seats,
        monthly_messages: STORE_PLANS.team.monthlyMessages,
        source: "operator",
      },
    ]);

    // The Space is created from it, with the plan's terms, and the grant is spent.
    const created = await fixture.createSpace(0, "Bypassed");
    expect(created).toMatchObject({
      status: 201,
      result: { kind: "created", status: "active" },
    });
    const entitlements = await fixture.api.control.db
      .selectFrom("entitlements")
      .select(["plan", "seats", "monthly_messages", "source", "active"])
      .execute();
    expect(entitlements).toEqual([
      {
        plan: "team",
        seats: STORE_PLANS.team.seats,
        monthly_messages: STORE_PLANS.team.monthlyMessages,
        source: "operator",
        active: 1,
      },
    ]);
    expect(await unusedGrants(fixture, listed)).toEqual([]);
    expect((await fixture.createSpace(0, "Too soon")).status).toBe(403);

    // Another Space to test: a new claim makes the next grant, from the number's own plan.
    expect((await claim(fixture, 0, LISTED)).result.kind).toBe("granted");
    expect((await fixture.createSpace(0, "Second")).status).toBe(201);

    // A number that is not on the list gets the answer production gives, and no grant.
    expect(await claim(fixture, 1, UNLISTED)).toEqual({
      status: 200,
      result: { kind: "none" },
    });
    expect(await unusedGrants(fixture, other)).toEqual([]);
    expect((await fixture.createSpace(1)).status).toBe(403);

    // A listed number claimed by another account is that account's grant: the bypass is by what the build sends.
    expect(await claim(fixture, 1, SECOND_LISTED)).toMatchObject({
      result: { kind: "granted", plan: "company" },
    });
    expect((await unusedGrants(fixture, other))[0]?.plan).toBe("company");
    expect((await fixture.spaces(1)).length).toBe(0);
    expect((await fixture.createSpace(1)).status).toBe(201);
  } finally {
    await fixture.cleanup();
  }
}, 60_000);

test("staging: a malformed number is refused and the logs name no number", async () => {
  const fixture = await spawnBillingApi({
    stores: false,
    users: 1,
    env: STAGING,
  });
  try {
    for (const phone of ["6591234567", "+0123", "", 5])
      expect(
        (
          await fixture.sessions[0]!("/v2/billing/plan-bypass", {
            phone,
          } as never)
        ).status,
      ).toBe(400);
    await claim(fixture, 0, LISTED);
    expect(
      fixture.api.lines.some((line) => line.includes('"billing.plan_bypass"')),
    ).toBe(true);
    expect(
      fixture.api.lines.some((line) => line.includes(LISTED.slice(1))),
    ).toBe(false);
  } finally {
    await fixture.cleanup();
  }
}, 60_000);

test("production ignores the list: the API does not start with it, and without it every number is none", async () => {
  // A production deployment that has the setting is refused at start, so it can never run with a bypass.
  await expect(
    spawnBillingApi({
      stores: false,
      users: 1,
      env: {
        SENTRY_ENVIRONMENT: "production",
        STAGING_PLAN_BYPASS_PHONES: LISTED,
      },
    }),
  ).rejects.toThrow();
  await expect(
    spawnBillingApi({
      stores: false,
      users: 1,
      env: { STAGING_PLAN_BYPASS_PHONES: LISTED },
    }),
  ).rejects.toThrow();

  // Production as deployed has no list: the listed number is asked to pay like anyone.
  const fixture = await spawnBillingApi({
    stores: false,
    users: 1,
    env: { SENTRY_ENVIRONMENT: "production" },
  });
  try {
    const [person] = fixture.userIds as [string];
    expect(await claim(fixture, 0, LISTED)).toEqual({
      status: 200,
      result: { kind: "none" },
    });
    expect(await unusedGrants(fixture, person)).toEqual([]);
    expect((await fixture.createSpace(0)).status).toBe(403);
  } finally {
    await fixture.cleanup();
  }
}, 60_000);
