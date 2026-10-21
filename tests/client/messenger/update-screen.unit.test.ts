import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { storeListingUrl } from "../../../packages/client/messenger/src/features/account/store-listing";
import {
  draw,
  env,
  loadSource,
  modifierOf,
  mount,
  nodes,
  pressable,
  useThemeKind,
  type Mounted,
  type Node,
} from "./ui.support";
import { said } from "./form-rows.support";

// The update screen opens when the API says this app version is too old (426).
// Its one title is the route's native bar; the page draws none (NU-04). It is
// the kit's FormScreen: one section whose footer says why, and an action area
// with Update (the primary, when there is a store listing) and Back to chats.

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

/** The words of the page: iOS keeps a section's footer in its props, Android draws it as text. */
const words = said;

test("the page has one title, the bar's: it draws no heading, and says which version it needs", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const tree = view();
    expect(
      nodes(tree, "Text").filter(
        (node) => node.props.accessibilityRole === "header",
      ),
    ).toHaveLength(0);
    // The route's own bar names the page; this page sets no title of its own.
    expect(
      nodes(tree, "Stack.Screen").filter(
        (node) =>
          (node.props.options as Record<string, unknown> | undefined)?.title !==
          undefined,
      ),
    ).toHaveLength(0);
    expect(words(tree)).not.toContain("Update telephone.computer");
    expect(words(tree)).toContain(
      "This version (0.1.0) is no longer supported for your account; version 0.2.0 or later is.",
    );
    expect(words(tree)).toContain("Chats on this phone keep working.");
    // Without a version to name, the sentence is still whole.
    expect(words(view({ minVersion: undefined }))).toContain(
      "no longer supported for your account. Install the latest version",
    );
  }
});

test("with a store listing Update is the one prominent button and Back to chats the quiet one; each does its own thing", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = view({
    onUpdate: () => calls.push("update"),
    onBack: () => calls.push("back"),
  });
  const update = pressable(tree, "Update");
  const back = pressable(tree, "Back to chats");
  (update.props.onPress as () => void)();
  (back.props.onPress as () => void)();
  expect(calls).toEqual(["update", "back"]);
  // The screen's one primary is Update (R-4); going back is the glass one beside it.
  expect(modifierOf(update.props.native as Node, "buttonStyle").style).toBe(
    "glassProminent",
  );
  expect(modifierOf(back.props.native as Node, "buttonStyle").style).toBe(
    "glass",
  );
  // Nothing says the link is missing.
  expect(words(tree)).not.toContain("no store link");
  // The same two buttons on Android.
  useThemeKind("android");
  const android = view();
  expect(pressable(android, "Update").props.native).toBeDefined();
  expect(pressable(android, "Back to chats").props.native).toBeDefined();
});

test("without a store listing there is no Update, Back to chats is the one primary, and the page says why", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const calls: string[] = [];
    const tree = view({ storeUrl: null, onBack: () => calls.push("back") });
    expect(
      nodes(tree, "Pressable").map((node) => node.props.accessibilityLabel),
    ).toEqual(["Back to chats"]);
    (pressable(tree, "Back to chats").props.onPress as () => void)();
    expect(calls).toEqual(["back"]);
    expect(words(tree)).toContain("This app has no store link yet");
    expect(words(tree)).toContain("Ask whoever gave you this version");
  }
  useThemeKind("ios-glass");
  expect(
    modifierOf(
      pressable(view({ storeUrl: null }), "Back to chats").props.native as Node,
      "buttonStyle",
    ).style,
  ).toBe("glassProminent");
});

test("a store that could not be opened is said, and the button stays", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const tree = view({ failed: true });
    expect(words(tree)).toContain("The store could not be opened.");
    expect(pressable(tree, "Update")).toBeDefined();
    expect(words(view())).not.toContain("The store could not be opened.");
  }
});

/** The screen as the app draws it, for the platform's store listing. */
function screen(): Mounted {
  useThemeKind("ios-glass");
  env.native.opened.length = 0;
  env.native.routes.length = 0;
  env.native.reported.length = 0;
  env.native.params = { minVersion: "0.2.0" };
  const mounted = mount(UpdateScreen, {});
  mounted.flush();
  return mounted;
}

const settle = () => new Promise<void>((done) => setTimeout(done, 0));

test("Update opens this build's store listing, and Back to chats goes to the chats", async () => {
  env.native.open = () => Promise.resolve(true);
  const page = screen();
  expect(words(page.tree)).toContain("(0.1.0)");
  expect(words(page.tree)).toContain("version 0.2.0 or later");
  (pressable(page.tree, "Update").props.onPress as () => void)();
  await settle();
  page.update({});
  expect(env.native.opened).toEqual([
    "https://apps.apple.com/app/id1234567890",
  ]);
  // It opened: nothing is said about the store.
  expect(words(page.tree)).not.toContain("The store could not be opened.");
  (pressable(page.tree, "Back to chats").props.onPress as () => void)();
  expect(env.native.routes).toEqual(["replace /chats"]);
});

test("a store that will not open is reported, not thrown, and the page says so", async () => {
  const failure = new Error("no store app");
  env.native.open = () => Promise.reject(failure);
  const page = screen();
  (pressable(page.tree, "Update").props.onPress as () => void)();
  await settle();
  expect(env.native.reported).toEqual([failure]);
  page.update({});
  expect(words(page.tree)).toContain("The store could not be opened.");
  // Trying again, once the store opens, clears it.
  env.native.open = () => Promise.resolve(true);
  (pressable(page.tree, "Update").props.onPress as () => void)();
  await settle();
  page.update({});
  expect(words(page.tree)).not.toContain("The store could not be opened.");
  expect(env.native.opened).toHaveLength(2);
});
