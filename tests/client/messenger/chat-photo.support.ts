import { mock } from "bun:test";
import { fileURLToPath } from "node:url";

// A chat's photo as every screen reads it: through `useMediaImage`, which needs the app's read model. The tests of a
// screen that draws chats (Search, the Space's shared chats) draw them with the photo a handle names, and record the
// handles whose photo could not be drawn.

const api = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/features/media/api.ts",
    import.meta.url,
  ),
);
const real = (await import(api)) as Record<string, unknown>;

/** The handles of the photos that could not be drawn. */
export const photoErrors: string[] = [];

/** The file a chat's photo is read as, for the handle its summary names. */
export const photoOf = (handle: string) => `file:///avatars/${handle}.jpg`;

await mock.module(api, () => ({
  ...real,
  useMediaImage: (_connection: unknown, handle: string | null) => ({
    state: { kind: "missing" },
    uri: handle === null ? null : photoOf(handle),
    drawn: false,
    attempt: 0,
    onLoad: () => undefined,
    onError: () => photoErrors.push(String(handle)),
  }),
}));
