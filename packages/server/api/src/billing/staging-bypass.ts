import type { StorePlanId } from "@common/contracts/plans";
import type { Env } from "../env";
import { STAGING_ENVIRONMENT } from "../limits";
import { parseBypassPhones } from "./bypass-phones";

/** The plan the staging bypass gives a number, or null when the number is not on the allowlist. */
export type StagingBypass = {
  planOf(phone: string): StorePlanId | null;
};

/**
 * The staging plan bypass (C150), or null. It exists only when the deployment is staging (`SENTRY_ENVIRONMENT` is
 * `staging`, as deploy/staging/api.fly.toml sets) and the allowlist is set; in any other deployment the setting is
 * not read, so production, development and the end-to-end stack have no bypass whatever is configured. `Env`
 * already refuses to start with the setting outside staging; this is the second, independent check at the point of
 * use.
 */
export function stagingBypassOf(
  env: r<Pick<Env, "SENTRY_ENVIRONMENT" | "STAGING_PLAN_BYPASS_PHONES">>,
): StagingBypass | null {
  const text = env.STAGING_PLAN_BYPASS_PHONES;
  if (
    env.SENTRY_ENVIRONMENT !== STAGING_ENVIRONMENT ||
    text === undefined ||
    text === ""
  )
    return null;
  const phones = parseBypassPhones(text);
  if (phones === null) return null;
  return { planOf: (phone: string) => phones.get(phone) ?? null };
}
