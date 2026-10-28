import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/primitives/Icon.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

// Stand-ins for what the info popover reaches outside the kit (UL-45). Imported for
// its effect by `ui-native.support.ts`.

// The native stack's header height, which the info popover reads for the room above the page: none outside a navigator, as in a test.
const { createContext } = (await import(resolved("react"))) as {
  createContext: (value: unknown) => unknown;
};
await mock.module(resolved("expo-router/react-navigation"), () => ({
  HeaderHeightContext: createContext(undefined),
}));
