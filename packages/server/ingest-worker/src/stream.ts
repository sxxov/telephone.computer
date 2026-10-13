import type { RedeemStreamTicketResult } from "@common/contracts/http/internal/jobs";
import { StreamTicket } from "@common/contracts/http/stream";
import { MAX_FRAME_BYTES } from "@common/contracts/limits";
import type { WorkerFrame } from "@common/contracts/ws/job-stream";
import type { createLogger } from "@server/common/platform/logger";
import type { Server, ServerWebSocket } from "bun";

type Device = { deviceId: string };
type StreamHandlers = {
  /** Spends the device's ticket with the API; only a redeemed ticket upgrades. */
  redeem: (ticket: string) => Promise<RedeemStreamTicketResult>;
  onConnect: (deviceId: string) => void;
  onMessage: (message: string | r<Uint8Array>) => void;
  onDisconnect: () => void;
};
type StreamOptions = {
  hostname: string;
  port: number;
  jobId: string;
  logger: ReturnType<typeof createLogger>;
};
type State = "starting" | "accepting" | "redeeming" | "connected" | "ended";

/**
 * The job's one device WebSocket at `/v2/jobs/{id}/stream`. It listens from
 * start-up, accepts a device only after the claim, upgrades only with a
 * redeemed ticket, and never takes a second device.
 */
class JobStream {
  readonly #server: Server<Device>;
  readonly #path: string;
  readonly #handlers: StreamHandlers;
  readonly #logger: ReturnType<typeof createLogger>;
  #socket: ServerWebSocket<Device> | undefined;
  #state: State = "starting";

  constructor(options: r<StreamOptions>, handlers: r<StreamHandlers>) {
    this.#path = `/v2/jobs/${encodeURIComponent(options.jobId)}/stream`;
    this.#handlers = handlers;
    this.#logger = options.logger;
    this.#server = Bun.serve<Device>({
      hostname: options.hostname,
      port: options.port,
      fetch: (request) => this.#upgrade(request),
      websocket: {
        // Frames up to twice the bound reach the decoder and get an error frame; larger ones drop the socket.
        maxPayloadLength: MAX_FRAME_BYTES * 2,
        open: (socket) => {
          this.#socket = socket;
          this.#state = "connected";
          this.#handlers.onConnect(socket.data.deviceId);
        },
        message: (_socket, message) => {
          this.#handlers.onMessage(message);
        },
        close: () => {
          this.#socket = undefined;
          if (this.#state === "connected") {
            this.#state = "ended";
            this.#handlers.onDisconnect();
          }
        },
      },
    });
  }

  get port(): number | undefined {
    return this.#server.port;
  }

  async #upgrade(request: Request) {
    if (new URL(request.url).pathname !== this.#path)
      return new Response(null, { status: 404 });
    if (this.#state === "starting") return new Response(null, { status: 503 });
    if (this.#state !== "accepting") return new Response(null, { status: 409 });
    const header = request.headers.get("authorization") ?? "";
    const ticket = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!StreamTicket.allows(ticket))
      return new Response(null, { status: 401 });
    this.#state = "redeeming";
    let redeemed: RedeemStreamTicketResult;
    try {
      redeemed = await this.#handlers.redeem(ticket);
    } finally {
      if (this.#state === "redeeming") this.#state = "accepting";
    }
    if (redeemed.kind !== "redeemed" || this.#state !== "accepting")
      return new Response(null, { status: 403 });
    // Set before the upgrade: Bun may run `open` inside it, and `open` marks the device connected.
    this.#state = "redeeming";
    if (
      !this.#server.upgrade(request, { data: { deviceId: redeemed.deviceId } })
    ) {
      this.#state = "accepting";
      return new Response(null, { status: 400 });
    }
    return undefined;
  }

  /** Opens the stream to a device; called once the job is claimed. */
  accept(): void {
    if (this.#state === "starting") this.#state = "accepting";
  }

  get connected(): boolean {
    return this.#state === "connected";
  }

  send(frame: r<WorkerFrame>): void {
    this.#socket?.send(JSON.stringify(frame));
  }

  /** Ends the device side: no new device, and the current socket closes. */
  close(code: number): void {
    this.#state = "ended";
    this.#socket?.close(code);
    this.#socket = undefined;
  }

  async stop(): Promise<void> {
    this.close(1001);
    await this.#server.stop(true);
    this.#logger.info("worker.stream_stopped", {});
  }
}

export function openJobStream(
  options: r<StreamOptions>,
  handlers: r<StreamHandlers>,
) {
  return new JobStream(options, handlers);
}
export type { JobStream };
