import {
  RedeemStreamTicket,
  type RedeemStreamTicketResult,
} from "@common/contracts/http/internal/jobs";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  workerBody,
  type InternalJobDeps,
  type WorkerEnvironment,
} from "./common";

const status = {
  redeemed: 200,
  invalid_ticket: 403,
} satisfies Record<RedeemStreamTicketResult["kind"], ContentfulStatusCode>;

/**
 * `POST /internal/v2/jobs/{id}/redeem-stream-ticket`: the worker spends the
 * device's single-use ticket; it must be unused, unexpired and bound to this
 * job and to the machine the capability names.
 */
export function redeemStreamTicketHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, RedeemStreamTicket);
    if (body instanceof Response) return body;
    const worker = context.get("worker");
    const result = await deps.tickets.redeem(
      {
        ticket: body.ticket,
        jobId: worker.jobId,
        machineId: worker.machineId,
        now: deps.clock.now(),
      },
      context.req.raw.signal,
    );
    deps.logger.info("stream.ticket_redeem", {
      requestId: context.get("requestId"),
      jobId: worker.jobId,
      machineId: worker.machineId,
      ...(result.kind === "redeemed" ? { deviceId: result.deviceId } : {}),
      state: result.kind,
    });
    return context.json(result, status[result.kind]);
  };
}
