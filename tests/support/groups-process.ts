import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { GroupCallerEvent, GroupCallerResult } from "./groups-caller-events";

const CorrelatedEvent = type({
  event: "string",
  "errorClass?": "string",
  "code?": "string",
  "requestId?": "string",
  "attempt?": "number",
});

function launchGroupCaller() {
  const ready = Promise.withResolvers<void>();
  let done:
    | ReturnType<
        typeof Promise.withResolvers<(typeof GroupCallerResult.infer)[]>
      >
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
        const event = GroupCallerEvent(message);
        if (event instanceof type.errors || event.event === "failed") {
          const error = new Error(
            event instanceof type.errors
              ? "Invalid group HTTP caller event"
              : `Group HTTP caller failed: ${JSON.stringify(event)}`,
          );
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
  void Promise.all([child.exited, output]).then(([code, streams]) => {
    failed = true;
    const error = new Error(
      `Group HTTP caller exited (${code}): ${streams.join("\n")}`,
    );
    ready.reject(error);
    done?.reject(error);
  });
  return {
    child,
    ready: ready.promise,
    start: () => {
      if (failed)
        return Promise.reject(new Error("Group HTTP caller is unavailable"));
      done = Promise.withResolvers<(typeof GroupCallerResult.infer)[]>();
      child.send({ kind: "start" });
      return done.promise;
    },
    close: async () => {
      child.disconnect();
      const code = await child.exited;
      const streams = await output;
      if (code !== 0 || streams.some((stream) => stream.length !== 0))
        throw new Error(
          `Group HTTP caller exited (${code}): ${streams.join("\n")}`,
        );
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
  lines: readonly string[],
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
  } catch (error) {
    for (const line of lines) {
      const event = CorrelatedEvent.assert(JSON.parse(line));
      if (
        ![
          "http.unhandled_error",
          "sqlite.write_retry",
          "auth.library",
        ].includes(event.event)
      )
        continue;
      process.stderr.write(
        `${JSON.stringify({
          event: event.event,
          errorClass: event.errorClass,
          code: event.code,
          requestId: event.requestId,
          attempt: event.attempt,
        })}\n`,
      );
    }
    throw error;
  } finally {
    await Promise.all(callers.map((caller) => caller.stop()));
  }
}
