import { join } from "node:path";
import { AppError } from "@server/common/platform/errors";

const connectorRuntimeGo =
  "packages/client/messenger/modules/connector-runtime/go";

// The connector runtime's SQLite needs FTS5 for message search (C105), which
// mattn/go-sqlite3 compiles only under this tag; every build passes it.
const GO_BUILD_TAGS = "sqlite_fts5";

// Runs the connector runtime's Go suite offline against the local toolchain
// and module cache, as the observed-work fixture does. GO_BIN overrides `go`.
export async function runGoTests(
  directory: string,
  inherited: r<NodeJS.ProcessEnv>,
): Promise<number> {
  const started = performance.now();
  let exit: number;
  try {
    const child = Bun.spawn(
      [inherited.GO_BIN ?? "go", "test", "-tags", GO_BUILD_TAGS, "./..."],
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
      durationMs: performance.now() - started,
      exit,
    }),
  );
  return exit;
}
