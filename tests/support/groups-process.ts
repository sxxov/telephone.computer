import { type } from "arktype";
import { fileURLToPath } from "node:url";

const Result = type({
  chatKey: "string",
  assigned: "boolean",
  accessEpoch: "number.integer >= 0",
});
const Event = type({ event: "'ready'" })
  .or({ event: "'done'", results: Result.array() })
  .or({ event: "'failed'" });

function launchGroupCaller() {
  const ready = Promise.withResolvers<void>();
  let done:
    | ReturnType<typeof Promise.withResolvers<(typeof Result.infer)[]>>
    | undefined;
  let failed = false;
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./groups-http-caller.ts", import.meta.url)),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: {},
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      ipc(message: unknown) {
        const event = Event(message);
        if (event instanceof type.errors || event.event === "failed") {
          const error = new Error("Group HTTP caller failed");
          ready.reject(error);
          failed = true;
          done?.reject(error);
        } else if (event.event === "ready") ready.resolve();
        else done?.resolve(event.results);
      },
    },
  );
  const output = Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  void child.exited.then(() => {
    failed = true;
    const error = new Error("Group HTTP caller exited before completion");
    ready.reject(error);
    done?.reject(error);
  });
  return {
    child,
    ready: ready.promise,
    start: () => {
      if (failed)
        return Promise.reject(new Error("Group HTTP caller is unavailable"));
      done = Promise.withResolvers<(typeof Result.infer)[]>();
      child.send({ kind: "start" });
      return done.promise;
    },
    close: async () => {
      child.disconnect();
      const code = await child.exited;
      const streams = await output;
      if (code !== 0 || streams.some((stream) => stream.length !== 0))
        throw new Error("Group HTTP caller exited unsuccessfully");
    },
    stop: async () => {
      if (child.exitCode === null) child.kill("SIGKILL");
      await Promise.allSettled([child.exited, output]);
    },
  };
}

export async function runGroupCallers(
  input: r<{
    origin: string;
    email: string;
    password: string;
    groupId: string;
    chats: string[];
  }>,
) {
  const callers = Array.from({ length: 5 }, () => launchGroupCaller());
  try {
    callers.forEach((caller, callerIndex) =>
      caller.child.send({ kind: "configure", ...input, callerIndex }),
    );
    await Promise.all(callers.map((caller) => caller.ready));
    const started = performance.now();
    const results = (
      await Promise.all(callers.map((caller) => caller.start()))
    ).flat();
    const durationMs = performance.now() - started;
    await Promise.all(callers.map((caller) => caller.close()));
    return { results, durationMs };
  } finally {
    await Promise.all(callers.map((caller) => caller.stop()));
  }
}
