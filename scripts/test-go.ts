import { join } from "node:path";
import { AppError } from "@server/common/platform/errors";

const connectorRuntimeGo =
  "packages/client/messenger/modules/connector-runtime/go";

// The connector runtime's SQLite needs FTS5 for message search (C105), which
// mattn/go-sqlite3 compiles only under sqlite_fts5; every build passes it. An
// end-to-end build also passes fakeconnector, which opens WhatsApp as the
// scripted fake source, and a recorder build passes recorder, which taps the
// real source (V1-13). The whole module runs under each set, so a break that
// only one build has (a file that stops compiling under a tag, a test that
// fails only against the fake source) cannot hide again (FT-11).
const GO_TAG_SETS = [
  "sqlite_fts5",
  "sqlite_fts5 fakeconnector",
  "sqlite_fts5 recorder",
] as const;

// Runs the connector runtime's Go suite offline against the local toolchain
// and module cache, once per tag set. GO_BIN overrides `go`. Every set runs
// even after a failure, so one run shows all of them; the exit is the first
// non-zero one.
export async function runGoTests(
  directory: string,
  inherited: r<NodeJS.ProcessEnv>,
): Promise<number> {
  let exit = 0;
  for (const tags of GO_TAG_SETS) {
    const code = await runGoTestSet(directory, inherited, tags);
    if (exit === 0) exit = code;
  }
  return exit;
}

async function runGoTestSet(
  directory: string,
  inherited: r<NodeJS.ProcessEnv>,
  tags: string,
): Promise<number> {
  const started = performance.now();
  let exit: number;
  try {
    const child = Bun.spawn(
      [inherited.GO_BIN ?? "go", "test", "-tags", tags, "./..."],
      {
        cwd: join(directory, connectorRuntimeGo),
        env: {
          ...inherited,
          GOTOOLCHAIN: "local",
          GOPROXY: "off",
          GOFLAGS: "-mod=readonly",
        },
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    exit = await child.exited;
  } catch (cause) {
    throw new AppError("go_test_spawn_failed", { cause });
  }
  console.log(
    JSON.stringify({
      event: "go_test",
      module: connectorRuntimeGo,
      tags,
      durationMs: performance.now() - started,
      exit,
    }),
  );
  return exit;
}
