import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { storeListingUrl } from "../../../packages/client/messenger/src/features/account/store-listing";
import {
  draw,
  env,
  loadSource,
  nodes,
  pressable,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The update screen opens when the API says this app version is too old (426).
// Its one title is the route's native bar; the page draws none (NU-04).

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/components/Icon.tsx",
    import.meta.url,
  ),
);
await mock.module(
  realpathSync(Bun.resolveSync("expo-constants", anchor)),
  () => ({
    default: { expoConfig: { version: "0.1.0" } },
  }),
);
// The screen reads its store listing once, as the bundler embeds it: set before it loads.
process.env.EXPO_PUBLIC_STORE_URL_IOS =
  "https://apps.apple.com/app/id1234567890";
const UpdateScreen = await loadSource(
  "features/account/screens/UpdateScreen.tsx",
  "UpdateScreen",
);
const UpdateView = await loadSource(
  "features/account/screens/UpdateScreen.tsx",
  "UpdateView",
);

const noop = () => undefined;
const view = (overrides: r<Record<string, unknown>> = {}) =>
  draw(UpdateView, {
    current: "0.1.0",
    minVersion: "0.2.0",
    storeUrl: "https://apps.apple.com/app/id1234567890",
    failed: false,
    onUpdate: noop,
    onBack: noop,
    ...overrides,
  });

test("the store listing is an HTTPS link from the build's settings; anything else is no listing", () => {
  expect(storeListingUrl("https://apps.apple.com/app/id1234567890")).toBe(
    "https://apps.apple.com/app/id1234567890",
  );
  expect(
    storeListingUrl("  https://play.google.com/store/apps/details?id=x.y  "),
  ).toBe("https://play.google.com/store/apps/details?id=x.y");
  for (const unusable of [
    undefined,
    "",
    "   ",
    "not a link",
    "http://apps.apple.com/app/id1",
    "itms-apps://apps.apple.com/app/id1",
    "https://user:secret@apps.apple.com/app/id1",
  ])
    expect(storeListingUrl(unusable)).toBeNull();
});

test("the page has one title, the bar's: it draws no heading, and says which version it needs", () => {
  useThemeKind("ios-glass");
  const tree = view();
  expect(
    nodes(tree, "Text").filter(
      (node) => node.props.accessibilityRole === "header",
    ),
  ).toHaveLength(0);
  expect(text(tree)).not.toContain("Update telephone.computer");
  expect(text(tree)).toContain(
    "This version (0.1.0) is no longer supported for your account; version 0.2.0 or later is.",
  );
  expect(text(tree)).toContain("Chats on this phone keep working.");
  // Without a version to name, the sentence is still whole.
  expect(text(view({ minVersion: undefined }))).toContain(
    "no longer supported for your account. Install the latest version",
  );
});

test("with a store listing the page offers Update as the native prominent button, and a plain Back to chats", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = view({
    onUpdate: () => calls.push("update"),
    onBack: () => calls.push("back"),
  });
  const update = pressable(tree, "Update");
  expect(update.props.native).toBeDefined();
  (update.props.onPress as () => void)();
  (pressable(tree, "Back to chats").props.onPress as () => void)();
  expect(calls).toEqual(["update", "back"]);
  // Nothing says the link is missing.
  expect(text(tree)).not.toContain("no store link");
  // The same buttons on Android.
  useThemeKind("android");
  expect(pressable(view(), "Update").props.native).toBeDefined();
});

test("without a store listing the Update button is hidden and the page says why", () => {
  useThemeKind("ios-glass");
  const tree = view({ storeUrl: null });
  expect(
    nodes(tree, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual(["Back to chats"]);
  expect(text(tree)).toContain("This app has no store link yet");
  expect(text(tree)).toContain("Ask whoever gave you this version");
});

test("a store that could not be opened is said, and the button stays", () => {
  useThemeKind("ios-glass");
  const tree = view({ failed: true });
  expect(text(tree)).toContain("The store could not be opened.");
  expect(pressable(tree, "Update")).toBeDefined();
});

/** The screen as the app draws it, for the platform's store listing. */
function screen(): Node {
  useThemeKind("ios-glass");
  env.native.opened.length = 0;
  env.native.routes.length = 0;
  env.native.reported.length = 0;
  env.native.params = { minVersion: "0.2.0" };
  return draw(UpdateScreen, {}) as Node;
}

test("Update opens this build's store listing, and Back to chats goes to the chats", async () => {
  env.native.open = () => Promise.resolve(true);
  const tree = screen();
  expect(text(tree)).toContain("(0.1.0)");
  expect(text(tree)).toContain("version 0.2.0 or later");
  (pressable(tree, "Update").props.onPress as () => void)();
  expect(env.native.opened).toEqual([
    "https://apps.apple.com/app/id1234567890",
  ]);
  (pressable(tree, "Back to chats").props.onPress as () => void)();
  expect(env.native.routes).toEqual(["replace /chats"]);
});

test("a store that will not open is reported, not thrown", async () => {
  const failure = new Error("no store app");
  env.native.open = () => Promise.reject(failure);
  const tree = screen();
  (pressable(tree, "Update").props.onPress as () => void)();
  await new Promise<void>((done) => setTimeout(done, 0));
  expect(env.native.reported).toEqual([failure]);
  env.native.open = () => Promise.resolve(true);
});
