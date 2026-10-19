import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { feature } from "./chats.support";
import {
  draw,
  env,
  load,
  nodes,
  styleOf,
  themeOf,
  useThemeKind,
} from "./ui.support";

// Every sheet on Android is M3's surfaceContainerLow (ui.md 1.10, DR-13):
// #F4F4F4 in light and #141414 in dark, through the kit's `popover` token,
// never white or the page colour. iOS keeps the system's sheets.

const sheetColor = (await load("components/Sheet.tsx", "sheetColor")) as (
  theme: unknown,
) => unknown;
const BottomSheet = await load("components/Sheet.tsx", "BottomSheet");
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

test("the sheet colour is surfaceContainerLow on Android, in light and dark, and the system background on iOS", () => {
  expect(sheetColor(themeOf("android"))).toBe("#F4F4F4");
  expect(sheetColor(themeOf("android-dark"))).toBe("#141414");
  // The reply sheet and the memories sheet draw `popover`, the same token.
  expect(themeOf("android").tokens.popover).toBe("#F4F4F4");
  expect(themeOf("android-dark").tokens.popover).toBe("#141414");
  expect(sheetColor(themeOf("ios"))).toBe(themeOf("ios").tokens.backgroundList);
});

test("a sheet route on Android is surfaceContainerLow with M3's 28 dp top corners; iOS asks nothing of the system's sheet", () => {
  useThemeKind("android");
  expect(useBar().sheet).toEqual({
    contentStyle: { backgroundColor: "#F4F4F4" },
    sheetCornerRadius: 28,
  });
  useThemeKind("android-dark");
  expect(useBar().sheet).toMatchObject({
    contentStyle: { backgroundColor: "#141414" },
  });
  useThemeKind("ios");
  expect(useBar().sheet).toEqual({});
  // Sources and Sign In are the app's sheet routes, and both take it.
  expect(routeOf("memories/sources")).toContain("...bar.sheet");
  expect(routeOf("settings/sign-in")).toContain("...bar.sheet");
});

test("the kit's bottom sheet is #F4F4F4 on Android, and #141414 in dark", () => {
  const child = { type: "Content", props: {} };
  for (const [kind, colour] of [
    ["android", "#F4F4F4"],
    ["android-dark", "#141414"],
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

test("the sign-in sheet's body is the sheet colour, not the page colour", () => {
  const body = (kind: "android" | "android-dark" | "ios") => {
    useThemeKind(kind);
    const tree = draw(SignInSheet, {
      providers: { apple: false, google: true },
      signingIn: false,
      onChoose: () => undefined,
    });
    return styleOf(nodes(tree, "View")[0]!).backgroundColor;
  };
  expect(body("android")).toBe("#F4F4F4");
  expect(body("android-dark")).toBe("#141414");
  expect(body("ios")).toBe(env.theme.tokens.backgroundList);
});
