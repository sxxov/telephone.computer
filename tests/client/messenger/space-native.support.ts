import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { env, everyNode, modifiersOf, type Node } from "./ui.support";

// What the native Space screens need beyond `ui.support`: the router's
// navigation (the form controls of `@expo/ui` are in `ui-native.support`, with
// the other native stand-ins; the readers of a native form's rows are in
// `form-rows.support`, re-exported here). A test file imports this right after
// `ui.support` and before it loads any component, because a module's export
// names are fixed when the first component imports it.
export * from "./form-rows.support";

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/primitives/Icon.tsx",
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
  // The kit's focus hooks (an action area's snackbar lift, a selection bar's takeover): the screen under test is the one on top.
  useFocusEffect: () => undefined,
  useIsFocused: () => true,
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
    addListener: () => () => undefined,
  }),
}));

/** A dialog the app asked through `dialogs`, as the root's host draws it: its words and its choices. */
export type AskedDialog = {
  title: string;
  message: string | undefined;
  choices: { label: string; tone: string }[];
  cancel: string;
};
type DialogRequest = {
  title: string;
  message?: string;
  actions: readonly {
    label: string;
    tone: string;
    run: (text: string) => void;
  }[];
  cancelLabel: string;
  onCancel: () => void;
};
const { dialogSlot } = (await import(
  realpathSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/src/ui/overlays/dialogs.ts",
        import.meta.url,
      ),
    ),
  )
)) as {
  dialogSlot: {
    subscribe: (
      listener: (request: r<DialogRequest> | null) => void,
    ) => () => void;
  };
};
let showing: r<DialogRequest> | null = null;
/** The dialogs asked so far, in order (`asked.length = 0` empties it). */
export const asked: AskedDialog[] = [];
dialogSlot.subscribe((request: r<DialogRequest> | null) => {
  showing = request;
  if (request !== null)
    asked.push({
      title: request.title,
      message: request.message,
      choices: request.actions.map((action) => ({
        label: action.label,
        tone: action.tone,
      })),
      cancel: request.cancelLabel,
    });
});

/** Lets an answered dialog's promise reach the code that awaits it. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

/** Answers the dialog on screen with the choice of this label, or cancels it with null; then lets the answer land. */
export async function answer(label: string | null): Promise<void> {
  const request = showing;
  if (request === null) throw new Error("No dialog is showing");
  if (label === null) request.onCancel();
  else {
    const action = request.actions.find((choice) => choice.label === label);
    if (action === undefined) throw new Error(`The dialog has no ${label}`);
    action.run("");
  }
  await settle();
}

const NATIVE_BUTTONS = /^(SwiftButton|ButtonView|\w*Button)$/u;

/**
 * Presses a button that is not a row: a row's own button (a link's Revoke, a
 * read's Try again) or a callout's action, found by what a screen reader
 * calls it, on either platform's native button.
 */
export function pressButton(tree: unknown, label: string): void {
  const found = buttonOf(tree, label);
  const press = (found.props.onPress ??
    found.props.onButtonPress ??
    found.props.onClick) as (() => void) | undefined;
  if (press === undefined) throw new Error(`Button ${label} takes no press`);
  press();
}

/** Whether that button takes no press now: SwiftUI's disabled, Compose's not enabled. */
export function buttonOff(tree: unknown, label: string): boolean {
  const found = buttonOf(tree, label);
  return (
    found.props.disabled === true ||
    found.props.enabled === false ||
    modifiersOf(found).some(
      (modifier) => modifier.$type === "disabled" && modifier.disabled === true,
    )
  );
}

/** The native button a screen reader calls this, on either platform. */
export function buttonOf(tree: unknown, label: string): Node {
  const found = everyNode(tree).find((node: r<Node>) => {
    if (!NATIVE_BUTTONS.test(String(node.type))) return false;
    // The module's button says its own words (`description`) where they differ from its label.
    if (node.props.label === label || node.props.description === label)
      return true;
    return modifiersOf(node).some(
      (modifier) =>
        (modifier.$type === "accessibilityLabel" && modifier.label === label) ||
        (modifier.$type === "semantics" &&
          modifier.contentDescription === label),
    );
  });
  if (found === undefined) throw new Error(`No button ${label}`);
  return found;
}
