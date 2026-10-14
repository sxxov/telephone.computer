import type {
  LocalConnection,
  MetaLoginStatus,
} from "@common/contracts/connector";
import type { MetaLoginStep } from "@common/contracts/native/meta-login";

type Field = Extract<
  MetaLoginStatus,
  { status: "input_required" }
>["fields"][number];

function field(input: r<MetaLoginStep["fields"][number]>): Field {
  return input.type === "select"
    ? {
        id: input.id,
        type: "select",
        label: input.label,
        options: input.options.map(
          (option: r<{ id: string; label: string }>) => ({
            id: option.id,
            label: option.label,
          }),
        ),
      }
    : { id: input.id, type: input.type, label: input.label };
}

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
    case "input_required":
      return {
        ...envelope,
        status: "input_required",
        stepToken: step.stepToken ?? "",
        instructions: step.instructions ?? "",
        fields: step.fields.map(field),
        canGoBack: step.canGoBack ?? false,
      };
    case "linked":
      return { ...envelope, status: "linked", accountId: step.accountId ?? "" };
    case "failed":
      return {
        ...envelope,
        status: "failed",
        code: step.code ?? "source_login_failed",
      };
    case "starting":
    case "waiting_for_approval":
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
