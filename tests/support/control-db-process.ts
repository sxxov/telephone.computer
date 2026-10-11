import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { readLines } from "./api-process";

export function spawnControlWriter(url: string, writer: number) {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./control-db-writer.ts", import.meta.url)),
      url,
      String(writer),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: {},
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const ready = Promise.withResolvers<void>();
  const lines: string[] = [];
  const stdout = readLines(child.stdout, (line) => {
    lines.push(line);
    const event = type({ event: "string" }).assert(JSON.parse(line));
    if (event.event === "db.writer_ready") ready.resolve();
  });
  const exited = Promise.all([
    child.exited,
    stdout,
    new Response(child.stderr).text(),
  ]).then(([code, , stderr]) => ({ code, stderr, stdout: lines.join("\n") }));
  void exited.then(
    (result) =>
      ready.reject(
        new Error(
          `Writer exited (${result.code}): ${result.stderr}${result.stdout}`,
        ),
      ),
    (error: unknown) => ready.reject(error),
  );
  return { child, ready: ready.promise, exited };
}
