import { MAX_FRAME_BYTES } from "@common/contracts/limits";
import { AppError } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { ServerWebSocket, WebSocketHandler } from "bun";
import type {
  JobRouter,
  RouteOutcome,
  RouteTarget,
  StreamSocketEvents,
  StreamUpgrade,
} from "./fly-replay";

type LocalRouterPolicy = {
  /** How long the API waits for the local worker to take the upgrade. */
  connectTimeoutMs: number;
};
type Frame = string | r<Uint8Array>;
// Bun's WebSocket takes headers; the DOM lib's constructor type does not say so.
const WorkerSocket = globalThis.WebSocket as unknown as new (
  url: string,
  options: Bun.WebSocketOptions,
) => WebSocket;

/**
 * The public listener's WebSocket handler: each upgraded socket carries the
 * events of the router that upgraded it. Install it on the public listener.
 */
export const streamSockets: WebSocketHandler<StreamSocketEvents> = {
  // As on the worker: frames up to twice the bound reach the worker's decoder.
  maxPayloadLength: MAX_FRAME_BYTES * 2,
  open: (socket) => socket.data.open(socket),
  message: (socket, message) => socket.data.message(message),
  close: (socket, code, reason) => socket.data.close(code, reason),
};

/** A close code a client socket may send: 1000 or an application code. */
function clientCode(code: number): number {
  return code >= 3000 && code <= 4999 ? code : 1000;
}

/** A close code a server socket may send; a lost worker is an internal error. */
function serverCode(code: number): number {
  if (code === 1005) return 1000;
  if (code === 1006 || code === 1015) return 1011;
  return code;
}

/**
 * Joins the device's socket on the API listener to the worker's socket. The
 * worker speaks first (`ready`), possibly before the device socket opens, so
 * its frames wait here until then.
 */
class SocketPipe implements StreamSocketEvents {
  readonly #upstream: WebSocket;
  readonly #opened = Promise.withResolvers<boolean>();
  readonly #pending: Frame[] = [];
  #device: ServerWebSocket<StreamSocketEvents> | undefined;
  #upstreamClosed: { code: number; reason: string } | undefined;

  constructor(upstream: WebSocket) {
    this.#upstream = upstream;
    upstream.binaryType = "arraybuffer";
    upstream.onopen = () => this.#opened.resolve(true);
    upstream.onerror = () => this.#opened.resolve(false);
    upstream.onmessage = (event: r<MessageEvent<unknown>>) => {
      const frame =
        typeof event.data === "string"
          ? event.data
          : new Uint8Array(event.data as ArrayBuffer);
      if (this.#device === undefined) this.#pending.push(frame);
      else this.#toDevice(frame);
    };
    upstream.onclose = (event: r<CloseEvent>) => {
      this.#opened.resolve(false);
      this.#upstreamClosed = { code: event.code, reason: event.reason };
      this.#device?.close(serverCode(event.code), event.reason);
    };
  }

  /** Whether the worker took the upgrade before the deadline. */
  async connected(signal: AbortSignal): Promise<boolean> {
    const aborted = () => this.#opened.resolve(false);
    signal.addEventListener("abort", aborted, { once: true });
    try {
      const opened = await this.#opened.promise;
      if (!opened) this.#upstream.close();
      return opened;
    } finally {
      signal.removeEventListener("abort", aborted);
    }
  }

  open(socket: ServerWebSocket<StreamSocketEvents>): void {
    this.#device = socket;
    for (const frame of this.#pending.splice(0)) this.#toDevice(frame);
    const closed = this.#upstreamClosed;
    if (closed !== undefined)
      socket.close(serverCode(closed.code), closed.reason);
  }

  message(message: Frame): void {
    if (this.#upstream.readyState === WebSocket.OPEN)
      this.#upstream.send(message);
  }

  close(code: number, reason: string): void {
    this.#device = undefined;
    this.#upstream.close(clientCode(code), reason);
  }

  /** Abandons a pipe whose device socket never opened. */
  abandon(): void {
    this.#upstream.close();
  }

  #toDevice(frame: Frame): void {
    // 0: the device socket is gone, so the worker loses its device too.
    if (this.#device?.send(frame) === 0) this.#upstream.close();
  }
}

/**
 * Local stand-in for `fly-replay`: the API opens the job's stream on the local
 * machine's loopback port with the device's ticket, then upgrades the device's
 * request and relays frames both ways. Only the ticket is forwarded.
 */
class LocalRouter implements JobRouter {
  readonly #port: (machineId: string) => number | null;
  readonly #policy: r<LocalRouterPolicy>;
  readonly #logger: r<ReturnType<typeof createLogger>>;

  constructor(
    port: (machineId: string) => number | null,
    policy: r<LocalRouterPolicy>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    this.#port = port;
    this.#policy = policy;
    this.#logger = logger;
  }

  async route(
    request: Request,
    target: r<RouteTarget>,
    upgrade: StreamUpgrade | undefined,
  ): Promise<RouteOutcome> {
    if (upgrade === undefined)
      throw new AppError("stream_upgrade_unavailable", {});
    const port = this.#port(target.machineId);
    if (port === null) return { kind: "unreachable" };
    const path = `/v2/jobs/${encodeURIComponent(target.jobId)}/stream`;
    const pipe = new SocketPipe(
      new WorkerSocket(`ws://127.0.0.1:${port}${path}`, {
        headers: { authorization: request.headers.get("authorization") ?? "" },
      }),
    );
    if (
      !(await pipe.connected(
        AbortSignal.timeout(this.#policy.connectTimeoutMs),
      ))
    ) {
      this.#logger.info("local.router_unreachable", {
        jobId: target.jobId,
        machineId: target.machineId,
      });
      return { kind: "unreachable" };
    }
    if (!upgrade(request, pipe)) {
      pipe.abandon();
      throw new AppError("stream_upgrade_failed", {});
    }
    return { kind: "routed", response: new Response(null, { status: 101 }) };
  }
}

export function createLocalRouter(
  port: (machineId: string) => number | null,
  policy: r<LocalRouterPolicy>,
  logger: r<ReturnType<typeof createLogger>>,
): JobRouter {
  return new LocalRouter(port, policy, logger);
}
