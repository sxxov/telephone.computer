import type { ServerWebSocket } from "bun";

export type RouteTarget = { jobId: string; machineId: string };
export type RouteOutcome =
  | { kind: "routed"; response: Response }
  /** The machine did not take the upgrade; the device retries shortly. */
  | { kind: "unreachable" };

/** What the API listener's WebSocket handler calls for a socket a router upgraded there. */
export interface StreamSocketEvents {
  open(socket: ServerWebSocket<StreamSocketEvents>): void;
  message(message: string | r<Uint8Array>): void;
  close(code: number, reason: string): void;
}
/** Upgrades the request on the API's own listener; false when it is not a WebSocket upgrade. */
export type StreamUpgrade = (
  request: Request,
  events: StreamSocketEvents,
) => boolean;

/** Hands a device's job-stream upgrade to the machine running the job. */
export interface JobRouter {
  route(
    request: Request,
    target: r<RouteTarget>,
    upgrade: StreamUpgrade | undefined,
  ): Promise<RouteOutcome>;
}

/**
 * On Fly the API answers with `fly-replay`, and the Fly proxy replays the
 * original upgrade request to the job's machine in the worker app, which
 * redeems the ticket and completes the upgrade itself. The proxy consumes this
 * response; the device never sees it.
 */
export function createFlyReplayRouter(workerApp: string): JobRouter {
  return {
    route: async (_request, target) => ({
      kind: "routed",
      response: new Response(null, {
        status: 204,
        headers: {
          "fly-replay": `app=${workerApp};instance=${target.machineId}`,
        },
      }),
    }),
  };
}
