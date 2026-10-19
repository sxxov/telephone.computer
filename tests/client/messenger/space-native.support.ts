import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { env } from "./ui.support";

// What the native Space screens need beyond `ui.support`: the router's
// navigation (the form controls of `@expo/ui` are in `ui-native.support`, with
// the other native stand-ins; the readers of a native form's rows are in
// `form-rows.support`, re-exported here). A test file imports this right after
// `ui.support` and before it loads any component, because a module's export
// names are fixed when the first component imports it.
export * from "./form-rows.support";

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/components/Icon.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

/** Where the router was sent, and whether it has a screen behind this one. */
export const router = { canGoBack: true };

const href = (target: unknown): string =>
  typeof target === "string"
    ? target
    : `${String((target as { pathname: string }).pathname)} ${JSON.stringify((target as { params?: unknown }).params ?? {})}`;
const stackPart = (type: string) => (props: r<Record<string, unknown>>) => ({
  type,
  props,
});
const Stack = Object.assign(stackPart("Stack"), {
  Screen: stackPart("Stack.Screen"),
  Title: stackPart("Stack.Title"),
  SearchBar: stackPart("Stack.SearchBar"),
  Toolbar: Object.assign(stackPart("Stack.Toolbar"), {
    Button: stackPart("Stack.Toolbar.Button"),
    Menu: stackPart("Stack.Toolbar.Menu"),
    MenuAction: stackPart("Stack.Toolbar.MenuAction"),
    View: stackPart("Stack.Toolbar.View"),
    Badge: stackPart("Stack.Toolbar.Badge"),
    Spacer: stackPart("Stack.Toolbar.Spacer"),
  }),
});
await mock.module(resolved("expo-router"), () => ({
  Stack,
  // The navigator's theme (ShellStack): the provider draws its children, and each theme says only whether it is dark.
  ThemeProvider: (props: r<{ children?: unknown }>) => props.children,
  DarkTheme: { dark: true },
  DefaultTheme: { dark: false },
  // Each call is recorded in `env.native.routes`, as "push /groups/new/chats".
  useRouter: () => ({
    push: (target: unknown) => env.native.routes.push(`push ${href(target)}`),
    replace: (target: unknown) =>
      env.native.routes.push(`replace ${href(target)}`),
    back: () => env.native.routes.push("back"),
    dismissTo: (target: unknown) =>
      env.native.routes.push(`dismissTo ${href(target)}`),
    canGoBack: () => router.canGoBack,
  }),
  useLocalSearchParams: () => env.native.params,
  // A screen in the middle of its stack (FirstRunPage asks).
  useNavigation: () => ({
    getState: () => ({ index: 1 }),
    canGoBack: () => true,
  }),
}));
