import { type } from "arktype";

export type FakeMachineRequest = {
  operation: string;
  method: string;
  path: string;
  query: Record<string, string>;
  authorization: string | null;
  nonce: string | null;
  body: unknown;
};
type FakeMachine = {
  id: string;
  name: string;
  state: string;
  instance_id: string;
  config: unknown;
};

const CreateBody = type({
  name: "string",
  config: "object",
  skip_launch: "boolean",
});
const UpdateBody = type({ config: "object", skip_launch: "boolean" });

function operation(method: string, parts: readonly string[]): string {
  const [id, action] = parts;
  if (id === undefined) return method === "GET" ? "list" : "create";
  if (action === "lease") return method === "POST" ? "lease" : "lease_release";
  if (action === "wait") return "wait";
  if (action === "start") return "start";
  if (method === "GET") return "get";
  return method === "DELETE" ? "destroy" : "update";
}

/** An in-memory Machines API: enough of the real routes to test the adapter's wire shapes. */
class FakeMachinesApi {
  readonly machines = new Map<string, FakeMachine>();
  readonly leases = new Map<string, string>();
  readonly requests: FakeMachineRequest[] = [];
  readonly failures: { operation: string; status: number; body?: string }[] =
    [];
  #ids = 0;
  #versions = 0;

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").slice(5).map(decodeURIComponent);
    const op = operation(request.method, parts);
    const text = await request.text();
    this.requests.push({
      operation: op,
      method: request.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      authorization: request.headers.get("authorization"),
      nonce: request.headers.get("fly-machine-lease-nonce"),
      body: text === "" ? undefined : JSON.parse(text),
    });
    const failure = this.failures.findIndex((entry) => entry.operation === op);
    if (failure >= 0) {
      const [entry] = this.failures.splice(failure, 1);
      return new Response(entry!.body ?? JSON.stringify({ error: "failed" }), {
        status: entry!.status,
      });
    }
    return this.#route(
      op,
      parts[0],
      request.headers,
      text === "" ? undefined : JSON.parse(text),
      url.searchParams,
    );
  }

  #version() {
    return `01J${String(++this.#versions).padStart(23, "0")}`;
  }

  #route(
    op: string,
    id: string | undefined,
    headers: Headers,
    body: unknown,
    query: URLSearchParams,
  ) {
    if (op === "list") return Response.json([...this.machines.values()]);
    if (op === "create") {
      const input = CreateBody.assert(body);
      const machine = {
        id: `e2${String(++this.#ids).padStart(12, "0")}`,
        name: input.name,
        state: input.skip_launch ? "created" : "started",
        instance_id: this.#version(),
        config: input.config,
      };
      this.machines.set(machine.id, machine);
      return Response.json(machine);
    }
    const machine = this.machines.get(id ?? "");
    if (machine === undefined)
      return Response.json({ error: "not found" }, { status: 404 });
    const nonce = headers.get("fly-machine-lease-nonce");
    if (op === "lease" || op === "lease_release")
      return this.#lease(op, machine.id, nonce);
    const lease = this.leases.get(machine.id);
    if (
      (op === "update" || op === "start") &&
      lease !== undefined &&
      lease !== nonce
    )
      return Response.json({ error: "lease mismatch" }, { status: 409 });
    return this.#act(op, machine.id, body, query);
  }

  /** One existing machine's update, start, destroy, wait or read, past its lease check. */
  #act(op: string, id: string, body: unknown, query: URLSearchParams) {
    const machine = this.machines.get(id)!;
    if (op === "update") {
      const input = UpdateBody.assert(body);
      const answer = { ...machine, instance_id: this.#version() };
      machine.config = input.config;
      machine.instance_id = answer.instance_id;
      // As Fly does: a running machine reboots into the new version; one that was not started is replaced
      // after the update answers (with its old state) and then stays stopped.
      machine.state =
        machine.state === "started" && !input.skip_launch
          ? "started"
          : "replacing";
      return Response.json(answer);
    }
    if (op === "start") return this.#start(machine.id);
    if (op === "destroy") {
      this.machines.delete(machine.id);
      return Response.json({ ok: true });
    }
    if (op === "wait") return this.#wait(machine.id, query.get("state"));
    return Response.json(machine);
  }

  /** A wait settles a replacement, as time does on Fly; it answers 408 when the machine never reaches the state. */
  #wait(id: string, state: string | null) {
    const machine = this.machines.get(id)!;
    if (machine.state === "replacing") machine.state = "stopped";
    return machine.state === state
      ? Response.json({ ok: true })
      : Response.json({ error: "timeout" }, { status: 408 });
  }

  #start(id: string) {
    const machine = this.machines.get(id)!;
    if (machine.state === "replacing")
      return Response.json(
        {
          error:
            "failed_precondition: machine getting replaced, refusing to start",
        },
        { status: 412 },
      );
    if (machine.state === "started")
      return Response.json(
        { error: "unable to start machine from current state: 'started'" },
        { status: 412 },
      );
    const previous = machine.state;
    machine.state = "started";
    return Response.json({
      previous_state: previous,
      migrated: false,
      new_host: "",
    });
  }

  #lease(op: string, id: string, nonce: string | null) {
    if (op === "lease") {
      if (this.leases.has(id))
        return Response.json({ error: "leased" }, { status: 409 });
      const leased = `nonce-${id}-${this.#versions}`;
      this.leases.set(id, leased);
      return Response.json(
        { status: "success", data: { nonce: leased, expires_at: 0 } },
        { status: 201 },
      );
    }
    if (this.leases.get(id) !== nonce)
      return Response.json({ error: "lease mismatch" }, { status: 409 });
    this.leases.delete(id);
    return Response.json({ status: "success", data: { ok: true } });
  }
}

export function makeFakeMachinesApi() {
  const api = new FakeMachinesApi();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => api.fetch(request),
  });
  return {
    url: new URL(`http://127.0.0.1:${server.port}/v1/`),
    api,
    fail: (op: string, status: number, body?: string) => {
      api.failures.push({
        operation: op,
        status,
        ...(body === undefined ? {} : { body }),
      });
    },
    cleanup: () => server.stop(true),
  };
}
