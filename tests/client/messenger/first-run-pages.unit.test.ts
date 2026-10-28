import { existsSync, readdirSync } from "node:fs";
import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  decideEntry,
  type FirstRunStep,
} from "../../../packages/client/messenger/src/features/auth/first-run";
import {
  requestNotificationPermission,
  type PermissionPlatform,
} from "../../../packages/client/messenger/src/features/auth/notification-permission";
import { fact, importsOf, settings, told } from "./first-run-ui.support";
import { barButton } from "./form-rows.support";
import { SHAPE_PATHS } from "../../../packages/client/messenger/src/ui/identity/shape/shapeArt";
import {
  draw,
  env,
  loadSource,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { iosStyleOf } from "./ui-kit.support";
import { heroShapes } from "./ui-glyph.support";

// The first run's pages on the platform's own components (C132, NU-12): what
// each asks of the native bar, the pager, the notification question on both
// platforms, the country picker, the reading progress of FTUE11, and how a
// killed app resumes. The import is in first-run-import, the WhatsApp stages
// in first-run-screens, and their waits in first-run-linking.

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );

// The screens' hooks are the app's: each is replaced by a recorder.
const signIn: {
  pending: boolean;
  calls: {
    provider: string;
    options: Record<string, (value: unknown) => void>;
  }[];
} = { pending: false, calls: [] };
await mock.module(messenger("src/features/account/api.ts"), () => ({
  useSignInWithProvider: () => ({
    isPending: signIn.pending,
    mutate: (
      provider: string,
      options: r<Record<string, (value: unknown) => void>>,
    ) => signIn.calls.push({ provider, options }),
  }),
}));
await mock.module(messenger("src/features/connections/api.ts"), () => ({
  useLinkedAccounts: () => ({ accounts: [] }),
}));
await mock.module(messenger("src/auth/native-providers.ts"), () => ({
  appleSignInAvailable: true,
  googleSignInAvailable: true,
}));
const asked: { done: (result: string) => void }[] = [];
await mock.module(messenger("src/features/auth/api.ts"), () => ({
  useAskForNotifications: (done: (result: string) => void) => ({
    isPending: false,
    mutate: () => asked.push({ done }),
  }),
}));

const page = (path: string, name: string) =>
  loadSource(`features/${path}`, name);
const HowItWorksPage = await page(
  "auth/components/HowItWorksPage.tsx",
  "HowItWorksPage",
);
const WelcomePage = await page(
  "auth/components/WelcomePage.tsx",
  "WelcomePage",
);
const WelcomeScreen = await page(
  "auth/screens/WelcomeScreen.tsx",
  "WelcomeScreen",
);
const NotificationsPage = await page(
  "auth/components/NotificationsPage.tsx",
  "NotificationsPage",
);
const NotificationsScreen = await page(
  "auth/screens/NotificationsScreen.tsx",
  "NotificationsScreen",
);
const AllSetPage = await page("auth/components/AllSetPage.tsx", "AllSetPage");
const AllSetArt = await page("auth/components/Illustrations.tsx", "AllSetArt");
const ImportingPage = await page(
  "sync/components/ImportingPage.tsx",
  "ImportingPage",
);
// The first run's pages are screens of the app's one stack (UL-69): the root layout lists them through the kit's
// `useFlowScreens` and the first run's own route table. The stand-in stack holds what that call returns.
const { FIRST_RUN_ROUTES } = (await import(
  messenger("src/features/auth/routes.ts")
)) as { FIRST_RUN_ROUTES: readonly unknown[] };
const useFlowScreens = (await import(
  messenger("src/ui/screens/FlowStack.tsx")
)) as unknown as {
  useFlowScreens: (props: r<Record<string, unknown>>) => unknown[];
};
const Layout: Component = () => ({
  type: "Stack",
  props: {
    children: useFlowScreens.useFlowScreens({
      prefix: "onboarding",
      routes: FIRST_RUN_ROUTES,
    }),
  },
});

/** A text with its no-break spaces as plain ones. */
const plain = (value: string) => value.replaceAll("\u00A0", " ");

const noop = () => undefined;
const call = (
  node: r<Node> | undefined,
  prop = "onPress",
  ...args: readonly unknown[]
) => (node?.props[prop] as (...given: readonly unknown[]) => unknown)(...args);

/** The title a page gives the native bar. */
const titleOf = (tree: unknown) =>
  (nodes(tree, "Stack.Screen")[0]?.props.options as { title: string }).title;

/** The bar items on one side. */
const toolbar = (tree: unknown, placement: "left" | "right") =>
  nodes(tree, "Stack.Toolbar").find(
    (node) => node.props.placement === placement,
  );

/** The primary button, the last pressable on the page. */
// The page indicator's dots come after the action area (drawn over its fade), so the primary is the last Pressable that is not a dot.
const primary = (tree: unknown) =>
  nodes(tree, "Pressable")
    .filter(
      (node) => !String(node.props.accessibilityLabel).startsWith("Page "),
    )
    .at(-1)!;

// ---------------------------------------------------------------- the bar

/** The options of one first-run page, as its route declares them. */
function optionsOf(tree: unknown, name: string): Record<string, unknown> {
  const screen = nodes(tree, "Stack.Screen").find(
    (node) => node.props.name === `onboarding/${name}`,
  );
  if (screen === undefined) throw new Error(`No onboarding/${name}`);
  return screen.props.options as Record<string, unknown>;
}

test("every first-run page is the platform's own bar: a large title on iOS, the top app bar on Android, the page colour behind both", () => {
  useThemeKind("ios");
  const ios = optionsOf(draw(Layout, {}), "how-it-works");
  expect(ios).toMatchObject({
    headerLargeTitleEnabled: true,
    headerTransparent: true,
    contentStyle: { backgroundColor: env.theme.color.surface.screen.base },
  });
  // iOS draws its own bar material and tint; the title is the label colour.
  expect(ios).not.toHaveProperty("headerShown");
  expect(ios).not.toHaveProperty("headerStyle");
  useThemeKind("android");
  const android = optionsOf(draw(Layout, {}), "how-it-works");
  expect(android).not.toHaveProperty("headerLargeTitleEnabled");
  expect(android).toMatchObject({
    headerTintColor: env.theme.color.text.primary,
    headerStyle: { backgroundColor: env.theme.color.surface.screen.base },
  });
});

test("every page of the first run is a route with its own title, which the bar shows from its first frame", () => {
  useThemeKind("ios");
  const layout = draw(Layout, {});
  const screens = nodes(layout, "Stack.Screen").map((node) => [
    node.props.name,
    (node.props.options as { title: string }).title,
  ]);
  const files = readdirSync(messenger("app/onboarding"))
    .map((name) => `onboarding/${name.replace(/\.tsx$/u, "")}`)
    .sort();
  // No layout file of its own: the pages are screens of the app's stack, so a link opens them like any page.
  expect(files).not.toContain("onboarding/_layout");
  expect(screens.map(([name]) => name).sort()).toEqual(files);
  expect(Object.fromEntries(screens)).toEqual({
    "onboarding/index": "All Your Chats",
    "onboarding/how-it-works": "One Inbox",
    "onboarding/about-you": "About You",
    "onboarding/link-apps": "Link Your Chat Apps",
    "onboarding/whatsapp": "Link WhatsApp",
    "onboarding/instagram": "Link Instagram",
    "onboarding/messenger": "Link Messenger",
    "onboarding/importing": "Importing Chats",
    "onboarding/notifications": "Get a Nudge",
    "onboarding/first-space": "First Space",
    "onboarding/done": "You're All Set",
  });
  // The welcome has no bar at all (C137), from its first frame; every other page keeps the platform's.
  const hidden = nodes(layout, "Stack.Screen")
    .filter(
      (node) =>
        (node.props.options as { headerShown?: boolean }).headerShown === false,
    )
    .map((node) => node.props.name);
  expect(hidden).toEqual(["onboarding/index"]);
  const welcome = draw(WelcomePage, {
    providers: { apple: true, google: true },
    signingIn: false,
    onChoose: noop,
    onLegal: noop,
  });
  expect(nodes(welcome, "Stack.Screen")[0]?.props.options).toEqual({
    headerShown: false,
  });
});

test("a killed app resumes on the step it was on: every step opens its own route, and the pages only render it, with the system's back", () => {
  useThemeKind("ios");
  const layout = nodes(draw(Layout, {}), "Stack.Screen").map(
    (node) => node.props.name,
  );
  const steps: FirstRunStep[] = [
    "welcome",
    "how-it-works",
    "about-you",
    "link-apps",
    "importing",
    "notifications",
    "first-space",
    "done",
  ];
  for (const step of steps) {
    const entry = decideEntry({
      inFirstRun: false,
      session: "present",
      account: "signed_in",
      linked: "some",
      progress: { kind: "in_progress", step },
      linkedChecked: false,
    });
    if (entry.kind !== "go") throw new Error(`${step} did not resume`);
    const route = entry.path.replace(/^\/onboarding\/?/u, "") || "index";
    expect(layout).toContain(`onboarding/${route}`);
    expect(existsSync(messenger(`app/onboarding/${route}.tsx`))).toBe(true);
  }
  // A page reached by replacing the route has no history: it asks for no back of its own.
  const resumed = draw(ImportingPage, {
    imports: importsOf([fact("chat_app_linked", "done")]),
    onContinue: noop,
    onLinkApp: noop,
  });
  const options = nodes(resumed, "Stack.Screen")[0]?.props.options;
  expect(options).toMatchObject({ title: "Importing Chats" });
  expect(options).not.toHaveProperty("headerBackVisible");
  expect(toolbar(resumed, "left")).toBeUndefined();
});

// ------------------------------------------------------------------ pager

function pager(pageNumber: number) {
  const chosen: number[] = [];
  let done = 0;
  let left = 0;
  const props = {
    page: pageNumber,
    onPage: (next: number) => chosen.push(next),
    onDone: () => done++,
    onLeave: () => left++,
  };
  return {
    mounted: mount(HowItWorksPage, props),
    chosen,
    done: () => done,
    left: () => left,
    props,
  };
}

test("How It Works is a real pager: three pages side by side, a title per page in the bar, Skip as a bar button on all but the last page", () => {
  useThemeKind("ios");
  const titles: string[] = [];
  for (const [index, label] of [
    [0, "Next"],
    [1, "Next"],
    [2, "Continue"],
  ] as const) {
    const { mounted } = pager(index);
    titles.push(titleOf(mounted.tree));
    expect(primary(mounted.tree).props.accessibilityLabel).toBe(label);
    const skip = nodes(mounted.tree, "Stack.Toolbar.Button").find(
      (node) => text(node) === "Skip",
    );
    expect(skip === undefined).toBe(index === 2);
    // The bar is one for the whole pager (AD1-25): Back on every page, so its corners never empty out.
    expect(barButton(mounted.tree, "Back")).toBeDefined();
  }
  expect(titles).toEqual([
    "One Inbox",
    "Memories That Help",
    "Private by Design",
  ]);
  const { mounted } = pager(0);
  const scroll = nodes(mounted.tree, "ScrollView").find(
    (node) => node.props.horizontal === true,
  );
  expect(scroll?.props).toMatchObject({
    pagingEnabled: true,
    showsHorizontalScrollIndicator: false,
  });
  // Each page is as wide as the screen, and the pager reaches the edges whatever the page's padding.
  const pages = nodes(scroll, "View").filter(
    (node) => styleOf(node).width === env.window.width,
  );
  expect(pages).toHaveLength(3);
  expect(styleOf(scroll!).marginHorizontal).toBe(
    -Number(styleOf(pages[0]!).paddingHorizontal),
  );
  // Only the page in view is read by a screen reader.
  expect(pages.map((node) => node.props.accessibilityElementsHidden)).toEqual([
    undefined,
    true,
    true,
  ]);
  expect(text(pages[0])).toContain("WhatsApp, Instagram and Messenger");
});

test("Back pages back from every page after the first and leaves the pager from the first (AD1-25)", () => {
  useThemeKind("ios");
  const second = pager(1);
  call(barButton(second.mounted.tree, "Back"));
  expect(second.chosen).toEqual([0]);
  expect(second.left()).toBe(0);
  const first = pager(0);
  call(barButton(first.mounted.tree, "Back"));
  expect(first.chosen).toEqual([]);
  expect(first.left()).toBe(1);
});

test("the page indicator and the buttons move the pager, a swipe that settles on a page reports it (the page's own scroll does not), and the last page's button goes on", () => {
  useThemeKind("ios");
  const first = pager(0);
  const dots = nodes(first.mounted.tree, "Pressable").filter((node) =>
    String(node.props.accessibilityLabel).startsWith("Page "),
  );
  expect(dots).toHaveLength(3);
  call(dots[2]);
  call(primary(first.mounted.tree));
  expect(first.chosen).toEqual([2, 1]);
  // Skip leaves the pager from any page.
  call(nodes(toolbar(first.mounted.tree, "right"), "Stack.Toolbar.Button")[0]);
  expect(first.done()).toBe(1);
  // A swipe settles at an offset: its page is reported, and a settle on the same page is not.
  const scroll = nodes(first.mounted.tree, "ScrollView").find(
    (node) => node.props.horizontal === true,
  );
  const settled = (x: number) =>
    call(scroll, "onMomentumScrollEnd", {
      nativeEvent: { contentOffset: { x } },
    });
  // A scroll the page made (to the page a dot or the button chose) reports nothing.
  settled(0);
  expect(first.chosen).toEqual([2, 1]);
  // The person's own swipe reports where it settled.
  call(scroll, "onScrollBeginDrag");
  settled(env.window.width);
  call(scroll, "onScrollBeginDrag");
  settled(0);
  expect(first.chosen).toEqual([2, 1, 1]);
  const last = pager(2);
  call(primary(last.mounted.tree));
  expect(last.done()).toBe(1);
  expect(last.chosen).toEqual([]);
});

test("a page change scrolls the pager to it, by the screen's width", () => {
  useThemeKind("ios");
  const { mounted, props } = pager(0);
  const scroll = nodes(mounted.tree, "ScrollView").find(
    (node) => node.props.horizontal === true,
  );
  const scrolled: unknown[] = [];
  (scroll!.props.ref as { current: unknown }).current = {
    scrollTo: (target: unknown) => scrolled.push(target),
  };
  mounted.update({ ...props, page: 2 });
  mounted.flush();
  expect(scrolled).toEqual([{ x: 2 * env.window.width, animated: true }]);
});

// ------------------------------------------------------------ the welcome

test("the welcome is the logo with its wordmark in the middle and the providers' own buttons under the terms, and nothing else (C137)", () => {
  useThemeKind("ios");
  const chosen: string[] = [];
  const tree = draw(WelcomePage, {
    providers: { apple: true, google: true },
    signingIn: false,
    onChoose: (provider: string) => chosen.push(provider),
  });
  // No bar: the page hides it, and has no bar items, no words or picture of its own.
  expect(nodes(tree, "Stack.Screen").map((node) => node.props.options)).toEqual(
    [{ headerShown: false }],
  );
  expect(nodes(tree, "Stack.Toolbar")).toHaveLength(0);
  expect(text(tree)).not.toContain("All Your Chats");
  expect(text(tree)).not.toContain("Together in one place");
  // The lockup (the mark over the wordmark), centred in the room above the buttons, under the status bar.
  const logo = nodes(tree, "View").find(
    (node) => node.props.accessibilityLabel === "telephone.computer",
  )!;
  // The lockup's shape (266 by 152), not the mark alone (31 by 58).
  expect(styleOf(logo).height).toBe(120);
  expect(styleOf(logo).width).toBeCloseTo((120 * 266) / 152, 5);
  const middle = nodes(tree, "View").find(
    (node) =>
      node !== logo &&
      nodes(node, "View").includes(logo) &&
      styleOf(node).justifyContent === "center",
  )!;
  expect(styleOf(middle)).toMatchObject({
    flex: 1,
    alignItems: "center",
    paddingTop: env.insets.top,
  });
  // The links' words and the last words of a benefit are tied with no-break spaces (AD0-97, AD1-10).
  expect(plain(text(tree))).toContain(
    "By continuing you agree to the Terms of Service",
  );
  call(nodes(tree, "AppleAuthenticationButton")[0]);
  call(pressable(tree, "Continue with Google"));
  expect(chosen).toEqual(["apple", "google"]);
  // Not signing in: no spinner, and nothing is dimmed.
  expect(nodes(tree, "ProgressView")).toHaveLength(0);
  const without = draw(WelcomePage, {
    providers: { apple: false, google: false },
    signingIn: false,
    onChoose: noop,
  });
  expect(nodes(without, "AppleAuthenticationButton")).toHaveLength(0);
  expect(text(without)).toContain("Google is not available in this build.");
});

test("a sign-in under way shows the system spinner and holds the buttons, so the wait is never silent", () => {
  useThemeKind("ios");
  const chosen: string[] = [];
  const tree = draw(WelcomePage, {
    providers: { apple: true, google: true },
    signingIn: true,
    onChoose: (provider: string) => chosen.push(provider),
  });
  expect(text(tree)).toContain("Signing in…");
  expect(nodes(tree, "ProgressView")).toHaveLength(1);
  expect(
    nodes(tree, "AppleAuthenticationButton")[0]?.props.onPress,
  ).toBeDefined();
  // Neither button is dimmed to a grey slab (AD0-10): each keeps its look and the press does nothing.
  call(nodes(tree, "AppleAuthenticationButton")[0]);
  call(pressable(tree, "Continue with Google"));
  expect(chosen).toEqual([]);
});

test("a sign-in that timed out or failed is the app's dialog saying why and what to do, and the first run goes on after one that worked", async () => {
  useThemeKind("ios");
  told.length = 0;
  signIn.calls.length = 0;
  env.native.routes.length = 0;
  const { ApiError } = await import(messenger("src/api/client.ts"));
  const tree = draw(WelcomeScreen, {});
  call(nodes(tree, "AppleAuthenticationButton")[0]);
  expect(signIn.calls.map((each) => each.provider)).toEqual(["apple"]);
  // The budget ran out: the call ended in `timeout`.
  signIn.calls[0]!.options.onError!(
    new ApiError("timeout", null, { waitedMs: 30_000 }),
  );
  expect(told).toEqual([
    {
      title: "Couldn't sign in",
      message:
        "The account service did not answer. Check your connection and try again.",
    },
  ]);
  // The service answered with a failure the provider's token earned.
  signIn.calls[0]!.options.onSuccess!({
    kind: "failed",
    code: "INVALID_TOKEN",
  });
  expect(told.at(-1)).toEqual({
    title: "Couldn't sign in",
    message: "That sign-in could not be verified. Try again.",
  });
  // A cancelled prompt says nothing; a sign-in that worked goes on to How It Works.
  signIn.calls[0]!.options.onSuccess!({ kind: "cancelled" });
  expect(told).toHaveLength(2);
  expect(env.native.routes).toEqual([]);
  signIn.calls[0]!.options.onSuccess!({ kind: "done" });
  expect(env.native.routes).toEqual(["replace /onboarding/how-it-works"]);
});

// ---------------------------------------------------------- notifications

function platform(
  os: string,
  more: Partial<PermissionPlatform> & { version?: number | string } = {},
) {
  const log: string[] = [];
  const platform: PermissionPlatform = {
    os,
    version: more.version ?? "26.0",
    readIos: async () => {
      log.push("read");
      return "not_determined";
    },
    requestIos: async () => {
      log.push("prompt");
      return "granted";
    },
    requestAndroid: async () => {
      log.push("prompt");
      return "granted";
    },
    ...more,
  };
  return { platform, log };
}

test("on iOS the question is the system's authorization prompt, shown once: a person who answered before is sent to the settings", async () => {
  // Not asked yet: the prompt is shown, and its answer is the result.
  const fresh = platform("ios");
  expect(await requestNotificationPermission(fresh.platform)).toBe("granted");
  expect(fresh.log).toEqual(["read", "prompt"]);
  const refused = platform("ios", {
    requestIos: async () => "denied",
  });
  expect(await requestNotificationPermission(refused.platform)).toBe("denied");
  // Already allowed, in any of the ways the system allows: nothing is asked.
  for (const status of ["granted", "provisional", "ephemeral"] as const) {
    const allowed = platform("ios", { readIos: async () => status });
    expect(await requestNotificationPermission(allowed.platform)).toBe(
      "granted",
    );
    expect(allowed.log).toEqual([]);
  }
  // A prompt answered with a provisional grant allows notifications too.
  const quiet = platform("ios", { requestIos: async () => "provisional" });
  expect(await requestNotificationPermission(quiet.platform)).toBe("granted");
  // Already refused: the system will not show its prompt again, and a tap that did nothing would be a lie.
  const before = platform("ios", { readIos: async () => "denied" });
  expect(await requestNotificationPermission(before.platform)).toBe("blocked");
  expect(before.log).toEqual([]);
});

test("on Android 13 and later the question is the POST_NOTIFICATIONS prompt, and never asking again leads to the settings; earlier releases need no asking", async () => {
  const android = (
    answer: "granted" | "denied" | "never_ask_again",
    version = 36,
  ) => platform("android", { version, requestAndroid: async () => answer });
  expect(await requestNotificationPermission(android("granted").platform)).toBe(
    "granted",
  );
  expect(await requestNotificationPermission(android("denied").platform)).toBe(
    "denied",
  );
  expect(
    await requestNotificationPermission(android("never_ask_again").platform),
  ).toBe("blocked");
  expect(
    await requestNotificationPermission(
      platform("android", { version: "33" }).platform,
    ),
  ).toBe("granted");
  const older = platform("android", { version: 32 });
  expect(await requestNotificationPermission(older.platform)).toBe("granted");
  expect(older.log).toEqual([]);
  // A system call that fails is the caller's to report: it is not turned into an answer.
  await expect(
    requestNotificationPermission({
      ...platform("android", { version: 36 }).platform,
      requestAndroid: async () => {
        throw new Error("permission service gone");
      },
    }),
  ).rejects.toThrow("permission service gone");
});

test('Get a Nudge shows the system\'s prompt from its one prominent primary (§0 R-4, R3-08), with "Skip" in the bar as on every flow page (AD0-78), no imitation of a notification, and the note after the picture', () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    env.system.os = kind;
    const tree = draw(NotificationsPage, {
      asking: false,
      blocked: false,
      onTurnOn: noop,
      onOpenSettings: noop,
      onSkip: noop,
    });
    expect(titleOf(tree)).toBe("Get a Nudge");
    expect(pressable(tree, "Turn on notifications")).toBeDefined();
    // Declining is the bar's "Skip", the one place and word of every flow page's decline (AD0-78).
    expect(barButton(tree, "Skip")).toBeDefined();
    expect(() => pressable(tree, "Not now")).toThrow();
    // The page's one primary is drawn prominent, as every page's is (R3-08 reverses DR-17's look-alike pair):
    // the prominent glass on iOS and the filled button on Android, alone in the action area.
    if (kind === "ios") {
      const buttons = nodes(tree, "SwiftButton");
      expect(buttons.map((button) => text(button))).toEqual([
        "Turn on notifications",
      ]);
      expect(buttons.map((button) => iosStyleOf(button))).toEqual([
        "prominent",
      ]);
    } else {
      const turnOn = pressable(tree, "Turn on notifications").props
        .native as Node;
      expect(turnOn.props).toMatchObject({
        variant: "filled",
        size: "medium",
        fillWidth: true,
      });
    }
    // The art is rings and a bell: no sender, no message, no banner, and no sparkle (C137).
    expect(nodes(tree, "Text").map(text).join(" ")).not.toMatch(
      /Needs a reply|Wei Jie/u,
    );
    expect(symbols(tree, "bell").length).toBeGreaterThan(0);
    expect(symbols(tree, "memory")).toHaveLength(0);
    // The note is a footnote in the caption style, after the picture.
    const note = nodes(tree, "Text").find((node) =>
      text(node).startsWith("Sender names and message previews"),
    )!;
    expect(styleOf(note).fontSize).toBe(
      env.theme.textStyle.caption.rn.fontSize,
    );
    const page = text(tree);
    expect(
      page.indexOf("We tell you when a message needs a reply"),
    ).toBeLessThan(page.indexOf("Sender names and message previews"));
    // On Android the bell is the picture's hero, in M3 Expressive's 12-sided cookie; iOS keeps the circle.
    expect(nodes(tree, "Path").length > 0).toBe(kind === "android");
    const busy = draw(NotificationsPage, {
      asking: true,
      blocked: false,
      onTurnOn: noop,
      onOpenSettings: noop,
      onSkip: noop,
    });
    expect(
      pressable(busy, "Turn on notifications").props.accessibilityState,
    ).toEqual({ disabled: true });
  }
  env.system.os = "ios";
});

test("when the system will not ask again a callout says so (§0 R-10), and the note comes after it", () => {
  useThemeKind("android");
  const tree = draw(NotificationsPage, {
    asking: false,
    blocked: true,
    onTurnOn: noop,
    onOpenSettings: noop,
    onSkip: noop,
  });
  const page = text(tree);
  const off = page.indexOf("Notifications are off for telephone.computer");
  expect(off).toBeGreaterThan(-1);
  expect(page.indexOf("Sender names and message previews")).toBeGreaterThan(
    off,
  );
});

test("when the system will not ask again the page says so and its button opens the system's settings; Skip still goes on", () => {
  useThemeKind("ios");
  const log: string[] = [];
  const tree = draw(NotificationsPage, {
    asking: false,
    blocked: true,
    onTurnOn: () => log.push("turn on"),
    onOpenSettings: () => log.push("settings"),
    onSkip: () => log.push("skip"),
  });
  expect(text(tree)).toContain("Notifications are off for telephone.computer");
  expect(text(tree)).toContain("Turn them on in Settings");
  expect(() => pressable(tree, "Turn on notifications")).toThrow();
  call(pressable(tree, "Open Settings"));
  call(barButton(tree, "Skip"));
  expect(log).toEqual(["settings", "skip"]);
});

test("the screen goes on to First Space after a grant, a refusal or Skip, stays for a blocked question, and opens the settings from there", () => {
  useThemeKind("ios");
  env.native.routes.length = 0;
  asked.length = 0;
  settings.opened = 0;
  const mounted = mount(NotificationsScreen, {});
  call(pressable(mounted.tree, "Turn on notifications"));
  expect(asked).toHaveLength(1);
  asked[0]!.done("granted");
  asked[0]!.done("denied");
  call(barButton(mounted.tree, "Skip"));
  expect(env.native.routes).toEqual([
    "push /onboarding/first-space",
    "push /onboarding/first-space",
    "push /onboarding/first-space",
  ]);
  // The system will not ask again: nothing moves, the page offers the settings.
  asked[0]!.done("blocked");
  mounted.flush();
  expect(env.native.routes).toHaveLength(3);
  expect(text(mounted.tree)).toContain(
    "Notifications are off for telephone.computer",
  );
  call(pressable(mounted.tree, "Open Settings"));
  expect(settings.opened).toBe(1);
  call(barButton(mounted.tree, "Skip"));
  expect(env.native.routes).toHaveLength(4);
});

// ---------------------------------------------------------------- picker

// ------------------------------------------------------------------- FTUE11

const reading = (more: object = {}) => ({
  state: "reading",
  read: 1240,
  found: 18000,
  unread: 0,
  fraction: 1240 / 18000,
  text: "1,240 of 18,000 messages read",
  note: null,
  ...more,
});
const allSet = (memories: object | null) => ({
  apps: 3,
  chats: 185,
  memories,
  onOpen: noop,
});

test("You're All Set recaps the apps and chats, and shows the reading progress in a native bar only when a Space was created", () => {
  useThemeKind("ios");
  const none = draw(AllSetPage, allSet(null));
  expect(titleOf(none)).toBe("You're All Set");
  expect(plain(text(none))).toContain("3 chat apps linked");
  expect(plain(text(none))).toContain("185 chats imported");
  expect(plain(text(none))).toContain("Memories appear as we find them");
  // No Space: nothing about reading is drawn.
  expect(nodes(none, "ProgressView")).toHaveLength(0);
  const progress = draw(AllSetPage, allSet(reading()));
  expect(text(progress)).toContain("1,240 of 18,000 messages read");
  // The native bar holds the share in whole percent.
  const [bar] = nodes(progress, "ProgressView");
  expect(bar?.props.value).toBeCloseTo(0.07, 6);
  // The bar is one element for a screen reader: its words and the whole percentage.
  const spoken = nodes(progress, "View").find(
    (node) => node.props.accessibilityRole === "progressbar",
  );
  expect(spoken?.props).toMatchObject({
    accessibilityLabel: "1,240 of 18,000 messages read",
    accessibilityValue: { min: 0, max: 100, now: 7 },
  });
});

test("You're All Set draws its three points as hero icons, as a new Space's welcome does: the platform's hero shape (AD0-34), one look for the job", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const shapes = (tree: unknown) =>
      heroShapes(tree, SHAPE_PATHS.cookie12Sided);
    // The picture's own shapes aside, each point adds the hero icon's.
    expect(shapes(draw(AllSetPage, allSet(null)))).toBe(
      shapes(draw(AllSetArt, {})) + 3,
    );
  }
  useThemeKind("ios");
});

test("once every message is read the line is a ticked point like the two above it, with no bar at all, on both platforms (AD2-10)", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const done = draw(
      AllSetPage,
      allSet(
        reading({
          state: "done",
          read: 21,
          found: 21,
          fraction: 1,
          text: "21 of 21 messages read",
        }),
      ),
    );
    expect(plain(text(done))).toContain("21 messages read");
    expect(text(done)).not.toContain("21 of 21");
    // No bar, whether it is a native bar or Material's: a finished bar with no track reads as a rule.
    expect(nodes(done, "ProgressView")).toHaveLength(0);
    expect(nodes(done, "LinearProgress")).toHaveLength(0);
    // Three ticked points, as when no Space was made: the apps, the chats and the messages.
    expect(
      heroShapes(done, SHAPE_PATHS.cookie12Sided) -
        heroShapes(draw(AllSetArt, {}), SHAPE_PATHS.cookie12Sided),
    ).toBe(3);
    // What could not be read stays said, under the points.
    const unread = draw(
      AllSetPage,
      allSet(
        reading({
          state: "done",
          read: 20,
          found: 21,
          fraction: 1,
          unread: 1,
          note: "1 message could not be read",
        }),
      ),
    );
    expect(plain(text(unread))).toContain("20 messages read");
    expect(text(unread)).toContain("1 message could not be read");
  }
  useThemeKind("ios");
});

test("the reading progress is indeterminate until the first message is found, and names the messages that could not be read", () => {
  useThemeKind("android");
  const waiting = draw(
    AllSetPage,
    allSet(
      reading({
        state: "waiting",
        read: 0,
        found: 0,
        fraction: 0,
        text: "Looking for messages to read",
      }),
    ),
  );
  expect(text(waiting)).toContain("Looking for messages to read");
  expect("progress" in (nodes(waiting, "LinearProgress")[0]?.props ?? {})).toBe(
    false,
  );
  const partial = draw(
    AllSetPage,
    allSet(reading({ unread: 12, note: "12 messages could not be read" })),
  );
  expect(text(partial)).toContain("12 messages could not be read");
  expect(nodes(partial, "LinearProgress")[0]?.props.progress).toBeCloseTo(
    0.07,
    6,
  );
  // Open my chats opens the app.
  const opened: string[] = [];
  call(
    primary(
      draw(AllSetPage, { ...allSet(null), onOpen: () => opened.push("open") }),
    ),
  );
  expect(opened).toEqual(["open"]);
});
