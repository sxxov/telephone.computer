import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const expoFetchModule = realpathSync(
  Bun.resolveSync(
    "expo/fetch",
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/src/data/control.ts",
        import.meta.url,
      ),
    ),
  ),
);

await mock.module(expoFetchModule, () => ({
  fetch: (
    input: RequestInfo | URL,
    init?: r<RequestInit>,
  ): Promise<Response> => {
    // native fetch takes a mutable RequestInit and does not write it; wr.unsafe cannot recover it through ReadonlyDeep's union distribution (agents.md §5)
    return globalThis.fetch(
      input,
      init as Parameters<typeof globalThis.fetch>[1],
    );
  },
}));
