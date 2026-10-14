import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import {
  connect,
  constants,
  type ClientHttp2Session,
  type IncomingHttpHeaders,
} from "node:http2";

type Http2Request = {
  /** `https://api.push.apple.com` or the sandbox; a fake server's `http://` origin in tests. */
  origin: string;
  path: string;
  headers: Record<string, string>;
  body: string;
};
export type Http2Response = {
  status: number;
  headers: Record<string, string>;
  body: string;
};
export interface Http2Transport {
  request(
    request: r<Http2Request>,
    signal: AbortSignal,
  ): Promise<Http2Response>;
  close(): Promise<void>;
}

function flatHeaders(headers: r<IncomingHttpHeaders>): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === "string" && !name.startsWith(":")) flat[name] = value;
  }
  return flat;
}

/**
 * APNs speaks only HTTP/2, which Bun's fetch does not, so this transport uses
 * node:http2. It keeps one connection per origin, as Apple asks, and forgets
 * a connection that errors, closes or receives GOAWAY; the next request opens
 * a new one.
 */
class Http2Sessions implements Http2Transport {
  readonly #sessions = new Map<string, ClientHttp2Session>();
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #maxResponseBytes: number;

  constructor(
    logger: r<ReturnType<typeof createLogger>>,
    maxResponseBytes: number,
  ) {
    this.#logger = logger;
    this.#maxResponseBytes = maxResponseBytes;
  }

  /** Sends one request; settles once, on the response's end, an error, a reset or the signal. */
  request(input: r<Http2Request>, signal: AbortSignal): Promise<Http2Response> {
    signal.throwIfAborted();
    const stream = this.#session(input.origin).request({
      ":method": "POST",
      ":path": input.path,
      ...input.headers,
    });
    return new Promise<Http2Response>((resolve, reject) => {
      let status = 0;
      let headers: Record<string, string> = {};
      const chunks: Buffer[] = [];
      let size = 0;
      let settled = false;
      const settle = (finish: () => void) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", abort);
        finish();
      };
      const abort = () => {
        stream.close(constants.NGHTTP2_CANCEL);
        settle(() => {
          reject(
            new AppError("apns_request_aborted", { cause: signal.reason }),
          );
        });
      };
      signal.addEventListener("abort", abort, { once: true });
      stream.on("response", (received) => {
        status = Number(received[":status"]);
        headers = flatHeaders(received);
      });
      stream.on("data", (chunk) => {
        const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        size += bytes.length;
        if (size <= this.#maxResponseBytes) chunks.push(bytes);
      });
      stream.on("end", () => {
        settle(() => {
          resolve({
            status,
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      });
      stream.on("error", (error) => {
        settle(() => {
          reject(new AppError("apns_request_failed", { cause: error }));
        });
      });
      // A stream reset without an error code closes without `end`.
      stream.on("close", () => {
        settle(() => {
          reject(new AppError("apns_request_failed", {}));
        });
      });
      stream.end(input.body);
    });
  }

  async close(): Promise<void> {
    const open = [...this.#sessions.values()];
    this.#sessions.clear();
    await Promise.all(
      open.map(
        (session) =>
          new Promise<void>((resolve) => {
            session.close(resolve);
          }),
      ),
    );
  }

  #session(origin: string): ClientHttp2Session {
    const existing = this.#sessions.get(origin);
    if (existing !== undefined && !existing.closed && !existing.destroyed)
      return existing;
    const opened = connect(origin);
    const forget = () => {
      if (this.#sessions.get(origin) === opened) this.#sessions.delete(origin);
    };
    // A failed connection fails its streams, which reject their own requests.
    opened.on("error", (error) => {
      forget();
      this.#logger.warn("apns.connection_error", errorFields(error));
    });
    opened.on("goaway", forget);
    opened.on("close", forget);
    this.#sessions.set(origin, opened);
    return opened;
  }
}

export function createHttp2Transport(
  logger: r<ReturnType<typeof createLogger>>,
  maxResponseBytes: number,
): Http2Transport {
  return new Http2Sessions(logger, maxResponseBytes);
}
