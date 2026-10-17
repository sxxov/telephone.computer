import type { Socket, TCPSocketListener } from "bun";

// The first-run scenario's network between the phone and the API: a proxy on loopback that the app and the
// Go runtime both call, so a scenario can fail a named route a number of times, hold one open until the
// client's own timeout fires, or take the network away and give it back. It forwards everything else byte
// for byte, which includes the job sockets (a WebSocket upgrade on the same origin), so it works at the TCP
// level: it reads each request's head to name its route, then pipes both directions. Every request but an
// upgrade is sent on with `Connection: close`, so each is one connection and each head is read. It is the only
// place the scenario breaks the network; the stack kills the API itself.

/** How a faulted request ends: an HTTP status of the given code, or never (the client's timeout ends it). */
export type RouteFaultKind = { readonly status: number } | "hang";

/** One request the proxy saw: its route, what it answered, and whether a fault answered it. */
export type SeenRequest = {
  readonly route: string;
  readonly status: number;
  readonly faulted: boolean;
};

/** Where the API listens when a request arrives, so a restarted API needs nothing changed here. */
export type Address = { readonly host: string; readonly port: number };

/** What the proxy asks of a socket. */
interface Wire {
  write(data: r<Uint8Array>): number;
  end(): void;
  terminate(): void;
}

/** One side of a connection that writes in full, keeping what the socket would not take until it drains. */
class Outlet {
  readonly #wire: Wire;
  #queue: Uint8Array[] = [];
  constructor(wire: Wire) {
    this.#wire = wire;
  }
  write(data: r<Uint8Array>): void {
    if (this.#queue.length > 0) {
      this.#queue.push(Uint8Array.from(data));
      return;
    }
    const written = this.#wire.write(data);
    if (written < data.byteLength)
      this.#queue.push(Uint8Array.from(data).subarray(written));
  }
  drain(): void {
    while (this.#queue.length > 0) {
      const next = this.#queue[0]!;
      const written = this.#wire.write(next);
      if (written < next.byteLength) {
        this.#queue[0] = next.subarray(written);
        return;
      }
      this.#queue.shift();
    }
  }
  end(): void {
    this.#wire.end();
  }
}

/** What a connection asks of the proxy that owns it. */
interface Policy {
  address(): Address;
  /** A fault that answers this route now, or nothing; a held request is given its release. */
  fault(route: string, answer: r<{ send(status: number): void }>): boolean;
  record(entry: r<SeenRequest>): void;
}

const HEAD_END = Buffer.from("\r\n\r\n");

/** The head with `Connection: close`, unless it asks for an upgrade, which must stay as asked. */
function closing(head: string): string {
  if (/^upgrade:\s*websocket/im.test(head)) return head;
  const lines = head
    .split("\r\n")
    .filter((line) => !/^connection:/i.test(line));
  lines.splice(1, 0, "Connection: close");
  return lines.join("\r\n");
}

function canned(status: number): Uint8Array {
  const body = JSON.stringify({ kind: "unavailable" });
  return Buffer.from(
    `HTTP/1.1 ${String(status)} Fault\r\nContent-Type: application/json\r\nContent-Length: ${String(body.length)}\r\nConnection: close\r\n\r\n${body}`,
  );
}

/** One client connection: its request head, then a pipe to the API. */
class Link {
  readonly #client: Outlet;
  readonly #policy: Policy;
  #head: Buffer = Buffer.alloc(0);
  #state: "head" | "piping" | "closed" = "head";
  #upstream: Outlet | undefined;
  #upstreamEnd: (() => void) | undefined;
  #waiting: Buffer[] = [];
  #answered = false;

  constructor(wire: Wire, policy: Policy) {
    this.#client = new Outlet(wire);
    this.#policy = policy;
  }

  drain(): void {
    this.#client.drain();
  }

  /** The client went away: the API side ends too. */
  closed(): void {
    this.#state = "closed";
    this.#upstreamEnd?.();
  }

  receive(bytes: r<Uint8Array>): void {
    const chunk = Buffer.from(bytes);
    if (this.#state === "closed") return;
    if (this.#state === "piping") {
      if (this.#upstream === undefined) this.#waiting.push(chunk);
      else this.#upstream.write(chunk);
      return;
    }
    this.#head = Buffer.concat([this.#head, chunk]);
    const end = this.#head.indexOf(HEAD_END);
    if (end < 0) return;
    const head = this.#head.subarray(0, end).toString("latin1");
    const rest = this.#head.subarray(end + HEAD_END.length);
    const [method, path] = head.split("\r\n")[0]!.split(" ");
    const route = `${method ?? ""} ${(path ?? "").split("?")[0]}`;
    const answered = this.#policy.fault(route, {
      send: (status: number) => this.#faulted(route, status),
    });
    if (answered) {
      this.#state = "closed";
      return;
    }
    this.#state = "piping";
    this.#connect(
      route,
      Buffer.concat([Buffer.from(`${closing(head)}\r\n\r\n`, "latin1"), rest]),
    );
  }

  #faulted(route: string, status: number): void {
    this.#policy.record({ route, status, faulted: true });
    this.#client.write(canned(status));
    this.#client.end();
  }

  #connect(route: string, request: r<Uint8Array>): void {
    const { host, port } = this.#policy.address();
    void Bun.connect({
      hostname: host,
      port,
      socket: {
        open: (up) => {
          this.#upstream = new Outlet(up);
          this.#upstreamEnd = () => up.end();
          this.#upstream.write(request);
          for (const chunk of this.#waiting.splice(0))
            this.#upstream.write(chunk);
        },
        data: (_up, chunk) => {
          if (!this.#answered) {
            this.#answered = true;
            const line = /^HTTP\/1\.[01] (\d{3})/.exec(
              chunk.toString("latin1", 0, 16),
            );
            if (line !== null)
              this.#policy.record({
                route,
                status: Number(line[1]),
                faulted: false,
              });
          }
          this.#client.write(chunk);
        },
        drain: () => this.#upstream?.drain(),
        close: () => this.#client.end(),
        error: () => this.#client.end(),
        // The API is not there (killed, or not yet listening): what Fly's proxy answers.
        connectError: () => this.#faulted(route, 502),
      },
    });
  }
}

export class FaultProxy implements Policy {
  /** Every request answered so far, oldest first. */
  readonly seen: SeenRequest[] = [];
  /** The proxy's origin: what the app and the runtime are told the API is. */
  readonly origin: string;
  readonly #target: () => Address;
  readonly #rules: {
    readonly match: RegExp;
    readonly kind: RouteFaultKind;
    remaining: number;
  }[] = [];
  readonly #held = new Set<() => void>();
  readonly #open = new Set<Socket<Link>>();
  #listener: TCPSocketListener<Link> | undefined;
  #port = 0;

  constructor(target: () => Address) {
    this.#target = target;
    this.#listen();
    this.origin = `http://127.0.0.1:${this.#port}`;
  }

  address(): Address {
    return this.#target();
  }

  record(entry: r<SeenRequest>): void {
    this.seen.push({ ...entry });
  }

  fault(route: string, answer: r<{ send(status: number): void }>): boolean {
    const rule = this.#rules.find(
      (item) => item.remaining > 0 && item.match.test(route),
    );
    if (rule === undefined) return false;
    rule.remaining -= 1;
    if (rule.kind === "hang") {
      // Held until the client gives up, or the scenario releases it.
      const release = (): void => {
        this.#held.delete(release);
        answer.send(504);
      };
      this.#held.add(release);
      return true;
    }
    answer.send(rule.kind.status);
    return true;
  }

  #listen(): void {
    const listener = Bun.listen<Link>({
      hostname: "127.0.0.1",
      port: this.#port,
      socket: {
        open: (client) => {
          client.data = new Link(client, this);
          this.#open.add(client);
        },
        data: (client, chunk) => client.data.receive(chunk),
        drain: (client) => client.data.drain(),
        close: (client) => {
          this.#open.delete(client);
          client.data.closed();
        },
        error: (client) => client.data.closed(),
      },
    });
    this.#listener = listener;
    this.#port = listener.port;
  }

  /**
   * Fails the next `times` requests whose "METHOD /path" matches. A status
   * answers at once; "hang" answers never, until released or stopped.
   */
  failRoute(pattern: string, times: number, kind: RouteFaultKind): void {
    this.#rules.push({ match: new RegExp(pattern), kind, remaining: times });
  }

  /** Answers the requests a "hang" fault is holding. */
  releaseHung(): void {
    for (const release of [...this.#held]) release();
  }

  /** Drops every fault that has not run out. */
  clearFaults(): void {
    this.#rules.length = 0;
  }

  /** The network gone: nothing listens and the open connections are cut. */
  networkDown(): void {
    this.#listener?.stop(true);
    this.#listener = undefined;
    for (const client of this.#open) client.terminate();
    this.#open.clear();
  }

  /** The network back, on the same port. */
  networkUp(): void {
    if (this.#listener === undefined) this.#listen();
  }

  stop(): void {
    this.releaseHung();
    this.networkDown();
  }
}
