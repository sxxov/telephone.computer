import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chatsOnly } from "../../../packages/client/messenger/src/features/auth/first-run-end";

// The first run's pages are screens of the app's one stack (UL-69), so ending it takes the stack back to Chats alone:
// a replace of the last page would leave "How It Works" and the rest under Chats.

test("the first run ends with Chats as the only page of the stack, a route the root layout declares", () => {
  const dispatched: unknown[] = [];
  chatsOnly({ dispatch: (action) => dispatched.push(action) });
  expect(dispatched).toEqual([
    {
      type: "RESET",
      payload: { index: 0, routes: [{ name: "chats/index" }] },
    },
  ]);
  const layout = readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/app/_layout.tsx",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  expect(layout).toContain('name="chats/index"');
});
