import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const expoFetchModule = realpathSync(
  Bun.resolveSync(
    "expo/fetch",
    fileURLToPath(
      new URL("../../messenger/src/data/control.ts", import.meta.url),
    ),
  ),
);

await mock.module(expoFetchModule, () => ({
  fetch: (
    input: wr<RequestInfo | URL>,
    init?: wr<RequestInit>,
  ): Promise<Response> => globalThis.fetch(input, init),
}));
