import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { call } from "./form-rows.support";
import { feature } from "./chats.support";
import {
  draw,
  env,
  load,
  nodes,
  pressable,
  styleOf,
  text,
  themeOf,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

// Every sheet on Android is M3's surfaceContainerLow (ui.md 1.10, DR-13):
// #F4F4F4 in light and #141414 in dark, through the kit's `popover` token,
// never white or the page colour. iOS keeps the system's sheets. A sheet route
// is the kit's `SheetScreen` (Sign In is one: its screen is in
// settings-native.unit.test.ts, its body here), which owns the surface; what
// it holds paints none of its own.

const sheetColor = (await load("components/Sheet.tsx", "sheetColor")) as (
  theme: unknown,
) => unknown;
const BottomSheet = await load("components/Sheet.tsx", "BottomSheet");
const SheetScreen = await load("screens/SheetScreen.tsx", "SheetScreen");
const useBar = (await load(
  "shell/ShellStack.tsx",
  "useBar",
)) as unknown as () => Record<"sheet", Record<string, unknown>>;
const SignInSheet = await feature(
  "account/components/settings/SignInSheet.tsx",
  "SignInSheet",
);

/** What the root layout declares for one route: the text of its `Stack.Screen`. */
function routeOf(name: string): string {
  const layout = readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/app/_layout.tsx",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const start = layout.indexOf(`name="${name}"`);
  expect(start).toBeGreaterThan(-1);
  return layout.slice(start, layout.indexOf("/>", start));
}

/** The modal surface: the page tone in light, a step above the page in dark (§0 R-1). */
const MODAL = { light: "#EEEEEE", dark: "#1C1C1C" } as const;

test("the sheet colour is the modal surface on Android, in light and dark, and the system background on iOS", () => {
  for (const [kind, scheme] of [
    ["android", "light"],
    ["android-dark", "dark"],
  ] as const) {
    const theme = themeOf(kind);
    expect(sheetColor(theme)).toBe(theme.color.surface.modal.base);
    expect(sheetColor(theme)).toBe(MODAL[scheme]);
    // The reply sheet and the memories sheet draw `popover`, the same role.
    expect(theme.tokens.popover).toBe(theme.color.surface.modal.base);
  }
  expect(sheetColor(themeOf("ios"))).toBe(themeOf("ios").tokens.backgroundList);
});

test("a sheet route on Android is the modal surface with M3's 28 dp top corners, and on both platforms it dims what is behind at every detent (§0 R-9)", () => {
  useThemeKind("android");
  expect(useBar().sheet).toEqual({
    contentStyle: { backgroundColor: MODAL.light },
    sheetCornerRadius: 28,
    sheetLargestUndimmedDetentIndex: "none",
  });
  useThemeKind("android-dark");
  expect(useBar().sheet).toMatchObject({
    contentStyle: { backgroundColor: MODAL.dark },
  });
  useThemeKind("ios");
  expect(useBar().sheet).toEqual({ sheetLargestUndimmedDetentIndex: "none" });
  // Sources and Sign In are the app's sheet routes, and both take it.
  expect(routeOf("memories/sources")).toContain("...bar.sheet");
  expect(routeOf("settings/sign-in")).toContain("...bar.sheet");
});

test("the kit's bottom sheet is the modal surface on Android, in light and dark", () => {
  const child = { type: "Content", props: {} };
  for (const [kind, colour] of [
    ["android", MODAL.light],
    ["android-dark", MODAL.dark],
  ] as const) {
    useThemeKind(kind);
    const open = draw(BottomSheet, {
      open: true,
      onDismiss: () => undefined,
      children: child,
    });
    expect(nodes(open, "ModalBottomSheet")[0]?.props.containerColor).toBe(
      colour,
    );
  }
});

test("a sheet screen is the modal surface on Android, in light and dark, and the system's modal base on iOS: its route and the page under its content", () => {
  const options = (tree: unknown) =>
    Object.assign(
      {},
      ...nodes(tree, "Stack.Screen").map(
        (node) => node.props.options as Record<string, unknown>,
      ),
    ) as { contentStyle: { backgroundColor: unknown } };
  for (const [kind, colour] of [
    ["android", MODAL.light],
    ["android-dark", MODAL.dark],
  ] as const) {
    useThemeKind(kind);
    const tree = draw(SheetScreen, { title: "Sign In", children: "Body" });
    expect(options(tree).contentStyle.backgroundColor).toBe(colour);
    // What the sheet holds is drawn on the same base.
    expect(
      nodes(tree, "View").some(
        (node) => styleOf(node).backgroundColor === colour,
      ),
    ).toBe(true);
  }
  useThemeKind("ios");
  const ios = draw(SheetScreen, { title: "Sign In", children: "Body" });
  expect(options(ios).contentStyle.backgroundColor).toBe(
    env.theme.color.surface.modal.base,
  );
});

test("the sign-in sheet's body paints no page of its own: the sheet screen's modal surface shows through, in light and dark", () => {
  for (const kind of ["android", "android-dark", "ios"] as const) {
    useThemeKind(kind);
    const tree = draw(SignInSheet, {
      providers: { apple: false, google: true },
      signingIn: false,
      onChoose: () => undefined,
    });
    // Its outermost view is layout only; the buttons keep their own fills.
    expect(styleOf(nodes(tree, "View")[0]!).backgroundColor).toBeUndefined();
  }
});

test("the sign-in sheet offers each provider's own button, and waits while a sign-in runs", () => {
  const kinds: ThemeKind[] = ["ios", "android"];
  for (const kind of kinds) {
    useThemeKind(kind);
    const chosen: string[] = [];
    const draws = (
      extra: r<Record<string, unknown>> = {},
      providers = { apple: true, google: true },
    ) =>
      draw(SignInSheet, {
        providers,
        signingIn: false,
        onChoose: (provider: string) => chosen.push(provider),
        ...extra,
      });
    const tree = draws();
    expect(text(tree)).toContain("Sign in to create Spaces");
    const [apple] = nodes(tree, "AppleAuthenticationButton");
    call(apple!);
    call(pressable(tree, "Continue with Google"));
    expect(chosen).toEqual(["apple", "google"]);
    // Where Apple's sign-in does not exist there is no button for it, and a missing Google is said.
    const android = draws({}, { apple: false, google: false });
    expect(nodes(android, "AppleAuthenticationButton")).toHaveLength(0);
    expect(text(android)).toContain("Google is not available in this build.");
    // While it runs the buttons wait.
    const busy = draws({ signingIn: true });
    expect(
      nodes(busy, "AppleAuthenticationButton")[0]?.props.onPress,
    ).toBeDefined();
    expect(pressable(busy, "Continue with Google").props.disabled).toBe(true);
    expect(text(busy)).toContain("Signing in…");
  }
});
