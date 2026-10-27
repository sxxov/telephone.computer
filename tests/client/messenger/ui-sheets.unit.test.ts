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

const SheetFrame = await load("overlays/native/sheetFrame.tsx", "SheetFrame");
const SheetScreen = await load("screens/SheetScreen.tsx", "SheetScreen");
const useBar = (await load(
  "shell/ShellStack.tsx",
  "useBar",
)) as unknown as () => Record<"sheet" | "sheetFit", Record<string, unknown>>;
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

test("a sheet route on Android is the modal surface with M3's 28 dp top corners, and on both platforms it dims what is behind at every detent (§0 R-9)", () => {
  useThemeKind("android");
  expect(useBar().sheet).toEqual({
    contentStyle: { backgroundColor: MODAL.light },
    sheetCornerRadius: 28,
    // One height, the screen less the status bar: the handle never sits in the status bar (AD0-116), and the sheet's content is laid out at the height it is seen at, not at a taller one slid down (AD0-103).
    sheetAllowedDetents: [1 - env.insets.top / env.window.height],
    sheetLargestUndimmedDetentIndex: "none",
  });
  expect(env.insets.top).toBeGreaterThan(0);
  expect(useBar().sheet.sheetAllowedDetents).toHaveLength(1);
  useThemeKind("android-dark");
  expect(useBar().sheet).toMatchObject({
    contentStyle: { backgroundColor: MODAL.dark },
  });
  // A sheet of a few rows that scroll nothing (Sign In) is as tall as its content on Android.
  expect(useBar().sheetFit).toMatchObject({
    sheetAllowedDetents: "fitToContents",
    sheetCornerRadius: 28,
  });
  useThemeKind("ios");
  expect(useBar().sheet).toEqual({ sheetLargestUndimmedDetentIndex: "none" });
  // iOS keeps the system's detents either way.
  expect(useBar().sheetFit).toEqual(useBar().sheet);
  // Sources and Sign In are the app's sheet routes, and both take it.
  expect(routeOf("memories/sources")).toContain("...bar.sheet");
  expect(routeOf("settings/sign-in")).toContain("...bar.sheetFit");
});

test("the kit's sheet frame is the modal surface on Android, in light and dark", () => {
  const child = { type: "Content", props: {} };
  for (const [kind, colour] of [
    ["android", MODAL.light],
    ["android-dark", MODAL.dark],
  ] as const) {
    useThemeKind(kind);
    const open = draw(SheetFrame, {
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
  // `fit` (Android): the sheet and its body take their content's height, with the navigation bar's room under it; a sheet that fills its height does not.
  useThemeKind("android");
  const filled = draw(SheetScreen, { title: "Sign In", children: "Body" });
  const fits = draw(SheetScreen, {
    title: "Sign In",
    fit: true,
    children: "Body",
  });
  const body = (tree: unknown) =>
    nodes(tree, "View").find((node) => node.props.children === "Body");
  expect(styleOf(body(filled)!).flex).toBe(1);
  expect(styleOf(body(fits)!)).toEqual({ paddingBottom: env.insets.bottom });
  useThemeKind("ios");
  // iOS has detents of its own: `fit` changes nothing there.
  expect(
    styleOf(
      body(
        draw(SheetScreen, { title: "Sign In", fit: true, children: "Body" }),
      )!,
    ).flex,
  ).toBe(1);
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
    const google = pressable(busy, "Continue with Google");
    if (kind === "android") expect(google.props.disabled).toBe(true);
    else {
      // iOS keeps the button as it is (never dimmed, AD0-10) and ignores the press.
      const before = chosen.length;
      call(google);
      expect(chosen).toHaveLength(before);
    }
    expect(text(busy)).toContain("Signing in…");
  }
});
