import {
  MetaLoginStatus,
  type LocalConnection,
} from "@common/contracts/connector";
import type { MetaLoginStep } from "@common/contracts/native/meta-login";

/** The bridge's flat step as the login's status, one shape per status. */
export function statusOf(step: r<MetaLoginStep>): MetaLoginStatus {
  const envelope = {
    version: 1,
    connectionId: step.connectionId,
    generation: step.generation,
    network: step.network === "instagram" ? "instagram" : "facebook_messenger",
    attemptId: step.attemptId,
  } as const;
  switch (step.status) {
    case "web_login_required":
      // A page step without its page or token is the connector's mistake: the
      // contract says which one is missing, and the login reports it as a failed read.
      return MetaLoginStatus.assert({
        ...envelope,
        status: "web_login_required",
        stepToken: step.stepToken,
        web: step.web,
        ...(step.notice === undefined ? {} : { notice: step.notice }),
      });
    case "linked":
      return { ...envelope, status: "linked", accountId: step.accountId ?? "" };
    case "failed":
      return {
        ...envelope,
        status: "failed",
        code: step.code ?? "source_login_failed",
      };
    case "starting":
    case "cancelling":
    case "cancelled":
      return { ...envelope, status: step.status };
  }
}

/** The bridge request naming one attempt of an open connection. */
export function attemptRequest(
  connection: r<LocalConnection>,
  attemptId: string,
) {
  return {
    network: connection.network,
    connectionId: connection.connectionId,
    generation: connection.generation,
    attemptId,
  };
}

/**
 * Waits for attempts' next step change: `stepChanged` arms a wait, and each
 * onMetaLoginStep event releases its attempt's waits.
 */
export function createStepWaits() {
  const waiting = new Map<string, (() => void)[]>();
  return {
    stepChanged(_connection: r<LocalConnection>, attemptId: string) {
      return new Promise<void>((resolve: () => void) => {
        waiting.set(attemptId, [...(waiting.get(attemptId) ?? []), resolve]);
      });
    },
    changed(attemptId: string): void {
      const released = waiting.get(attemptId) ?? [];
      waiting.delete(attemptId);
      for (const release of released) release();
    },
  };
}
