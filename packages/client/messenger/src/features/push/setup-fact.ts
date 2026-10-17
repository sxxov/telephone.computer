import type { FactReport } from "../sync/setup-report";
import type { PushOutcome } from "./registration";

/** A relay or API answer as a reason code: lower-case letters and underscores, as the checklist takes them. */
function code(prefix: string, reason: string): string {
  return `${prefix}${reason.toLowerCase().replace(/[^a-z_]/g, "_")}`.slice(
    0,
    64,
  );
}

/** `ensure` itself threw (the network, the keychain, the native receiver): the cause goes to Sentry, the checklist gets the code. */
export const PUSH_ERROR: FactReport = {
  fact: "push_registered",
  state: "failing",
  code: "push_error",
  counts: [],
};

/**
 * The checklist's "push registered" fact from what ensuring each open
 * connection's registration returned: done when every one is registered with
 * the relay and its linked accounts' sources, otherwise the one that asks the
 * most. A phone the API does not know yet (`device_required`) is working: the
 * fact runs again when the device registered turns done. An ended session is
 * the person's to fix; anything else the relay or API refused is failing with
 * its reason.
 */
export function pushFact(outcomes: readonly r<PushOutcome>[]): FactReport {
  let waiting = false;
  let failing: string | null = null;
  for (const outcome of outcomes) {
    if (outcome.kind === "push_unavailable") failing ??= "push_no_token";
    else if (outcome.kind === "not_registered") {
      if (outcome.reason === "unauthenticated")
        return {
          fact: "push_registered",
          state: "needs_user",
          code: "sign_in",
          counts: [],
        };
      if (outcome.reason === "device_required") waiting = true;
      else failing ??= code("push_", outcome.reason);
    }
  }
  if (failing !== null)
    return {
      fact: "push_registered",
      state: "failing",
      code: failing,
      counts: [],
    };
  if (waiting)
    return {
      fact: "push_registered",
      state: "working",
      code: "waiting_for_device",
      counts: [],
    };
  const sources = outcomes.reduce(
    (sum: number, outcome: r<PushOutcome>) =>
      outcome.kind === "not_registered" || outcome.kind === "push_unavailable"
        ? sum
        : sum + outcome.sourceRegistered,
    0,
  );
  return {
    fact: "push_registered",
    state: "done",
    code: null,
    counts: [
      { name: "networks", value: outcomes.length },
      { name: "sources", value: sources },
    ],
  };
}
