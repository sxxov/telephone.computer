import { type } from "arktype";

const CreateDatabase = type({ name: "string", group: "string" });
export type PlatformStep = "inspect" | "create" | "mint" | "delete";
export type FakeDatabase = {
  id: string;
  name: string;
  hostname: string;
  group: string;
};
export type FakePlatformRequest = {
  step: PlatformStep;
  name: string;
  authorization: string | null;
  expiration: string | null;
};

class PlatformState {
  readonly databases = new Map<string, FakeDatabase>();
  readonly requests: FakePlatformRequest[] = [];
  readonly failures = new Set<PlatformStep>();
  readonly changed = new EventTarget();
  created = 0;
  minted = 0;
  held: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  createObserved: ReturnType<typeof Promise.withResolvers<string>> | undefined;

  async create(request: Request) {
    const input = CreateDatabase.assert(await request.json());
    if (this.databases.has(input.name))
      return Response.json({ error: "Database exists" }, { status: 409 });
    const database = {
      id: `synthetic-db-${++this.created}`,
      name: input.name,
      hostname: `${input.name}.example.test`,
      group: input.group,
    };
    this.databases.set(input.name, database);
    this.createObserved?.resolve(input.name);
    await this.held?.promise;
    return Response.json({
      database: {
        DbId: database.id,
        Name: database.name,
        Hostname: database.hostname,
      },
    });
  }

  async fetch(request: Request) {
    const url = new URL(request.url);
    const path = url.pathname.split("/");
    const name = decodeURIComponent(path[5] ?? "");
    const step: PlatformStep =
      path[6] === "auth"
        ? "mint"
        : request.method === "GET"
          ? "inspect"
          : request.method === "DELETE"
            ? "delete"
            : "create";
    this.requests.push({
      step,
      name,
      authorization: url.searchParams.get("authorization"),
      expiration: url.searchParams.get("expiration"),
    });
    this.changed.dispatchEvent(new Event("changed"));
    if (this.failures.delete(step))
      return Response.json(
        { error: "Synthetic Platform failure" },
        { status: 503 },
      );
    if (step === "create") return this.create(request);
    const database = this.databases.get(name);
    if (database === undefined)
      return Response.json({ error: "Database not found" }, { status: 404 });
    if (step === "inspect")
      return Response.json({
        database: {
          DbId: database.id,
          Name: database.name,
          Hostname: database.hostname,
          group: database.group,
        },
      });
    if (step === "delete") {
      this.databases.delete(name);
      return Response.json({ database: name });
    }
    return Response.json({ jwt: `synthetic-token-${++this.minted}` });
  }
}

export function makeFakeTursoPlatform() {
  const state = new PlatformState();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => state.fetch(request),
  });
  return {
    url: new URL(`http://127.0.0.1:${server.port}/v1/`),
    changed: state.changed,
    get requests(): readonly FakePlatformRequest[] {
      return state.requests;
    },
    get databases(): ReadonlyMap<string, FakeDatabase> {
      return state.databases;
    },
    get createdCount() {
      return state.created;
    },
    failNext: (step: PlatformStep) => {
      state.failures.add(step);
    },
    holdCreate: () => {
      state.held = Promise.withResolvers<void>();
      state.createObserved = Promise.withResolvers<string>();
      return state.createObserved.promise;
    },
    releaseCreate: () => {
      state.held?.resolve();
      state.held = undefined;
    },
    foreign: (name: string, group: string) => {
      state.databases.set(name, {
        id: "foreign-db",
        name,
        hostname: "foreign.example.test",
        group,
      });
    },
    cleanup: async () => {
      state.held?.resolve();
      await server.stop(true);
    },
  };
}
