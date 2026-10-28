import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  loadSource,
  mount,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  env,
  type Node,
} from "./ui.support";
import "./first-run-ui.support";
import { everyNode } from "./ui-nodes.support";
import { metaCopy } from "../../../packages/client/messenger/src/features/connections/meta-copy";
import { SIGN_IN_SETTLE_MS } from "../../../packages/client/messenger/src/limits";

// The Instagram and Messenger sign-in window (NU-13): the provider's own page
// in a web view that this screen only frames. The web view is native, so it
// is a host element here, and a test calls the handlers it was given.

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/features/connections/components/MetaSignInWindow.tsx",
    import.meta.url,
  ),
);
await mock.module(
  realpathSync(Bun.resolveSync("react-native-webview", anchor)),
  () => ({ WebView: "WebView" }),
);
const MetaSignInWindow = await loadSource(
  "features/connections/components/MetaSignInWindow.tsx",
  "MetaSignInWindow",
);

const instagramStep = {
  version: 1,
  connectionId: "connection-a",
  generation: "generation-a",
  network: "instagram",
  attemptId: "attempt-a",
  status: "web_login_required",
  stepToken: "step-a",
  web: {
    url: "https://www.instagram.com/accounts/login/",
    finishedPattern:
      "^https://www\\.instagram\\.com/(?:direct/(?:inbox/|t/[0-9]+/)?)?(?:\\?.*)?$",
    domains: ["instagram.com", "facebook.com"],
  },
};

/** A clock the test runs by hand: what was scheduled, and what was taken back. */
function manualClock() {
  const scheduled: { ms: number; run: () => void; cancelled: boolean }[] = [];
  return {
    scheduled,
    scheduler: {
      after: (ms: number, run: () => void) => {
        const entry = { ms, run, cancelled: false };
        scheduled.push(entry);
        return () => {
          entry.cancelled = true;
        };
      },
    },
    /** Runs everything that was scheduled and not taken back. */
    advance: () => {
      for (const entry of scheduled)
        if (!entry.cancelled) {
          entry.cancelled = true;
          entry.run();
        }
    },
  };
}

function window(
  extra: Record<string, unknown> = {},
  step: Record<string, unknown> = instagramStep,
) {
  const calls: string[] = [];
  const clock = manualClock();
  const mounted = mount(MetaSignInWindow, {
    copy: metaCopy("instagram"),
    step,
    busy: false,
    error: "",
    onFinish: () => calls.push("finish"),
    onCancel: () => calls.push("cancel"),
    scheduler: clock.scheduler,
    ...extra,
  });
  return { mounted, calls, clock };
}

const view = (mounted: r<{ tree: unknown }>): Node => {
  const [found] = nodes(mounted.tree, "WebView");
  if (found === undefined) throw new Error("No web view");
  return found;
};

type Load = { url: string; isTopFrame?: boolean };
const admits = (node: r<Node>, request: r<Load>) =>
  (node.props.onShouldStartLoadWithRequest as (request: r<Load>) => boolean)(
    request,
  );
const navigate = (node: r<Node>, url: string, loading: boolean) =>
  (
    node.props.onNavigationStateChange as (
      event: r<{
        url: string;
        loading: boolean;
      }>,
    ) => void
  )({ url, loading });

test("the window opens the connector's page and is titled by its host, with nothing injected and no private store", () => {
  useThemeKind("ios-glass");
  const { mounted } = window();
  const web = view(mounted);
  expect(web.props.source).toEqual({ uri: instagramStep.web.url });
  expect(nodes(mounted.tree, "Stack.Screen")[0]?.props.options).toMatchObject({
    title: "www.instagram.com",
    headerBackVisible: false,
    gestureEnabled: false,
    headerLargeTitleEnabled: false,
    headerTransparent: false,
  });
  // The page is not scripted, and its cookies are the platform store's, which the connector reads.
  for (const prop of [
    "injectedJavaScript",
    "injectedJavaScriptBeforeContentLoaded",
    "onMessage",
    "incognito",
    "cacheEnabled",
  ])
    expect(web.props[prop], prop).toBeUndefined();
  expect(web.props).toMatchObject({
    javaScriptEnabled: true,
    domStorageEnabled: true,
    sharedCookiesEnabled: false,
    originWhitelist: ["*"],
  });
  expect(web.props.userAgent).toBeUndefined();
  expect(styleOf(web)).toMatchObject({ flex: 1 });
});

test("until the provider's page has loaded once a loader stands in its frame, and it goes with the first finished load (C146)", () => {
  useThemeKind("ios-glass");
  const { mounted } = window();
  const loading = () =>
    everyNode(mounted.tree).some(
      (node: r<Node>) => node.props.accessibilityLabel === "Loading the page",
    );
  // Someone else's page, nothing of it on the phone: the blank body is not left to read as a dead page.
  expect(loading()).toBe(true);
  navigate(view(mounted), instagramStep.web.url, true);
  mounted.flush();
  expect(loading()).toBe(true);
  navigate(view(mounted), instagramStep.web.url, false);
  mounted.flush();
  expect(loading()).toBe(false);
});

test("the connector's browser identity is used when it asks for one", () => {
  useThemeKind("ios-glass");
  const agent =
    "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0 Safari/537.36";
  const { mounted } = window(
    {},
    { ...instagramStep, web: { ...instagramStep.web, userAgent: agent } },
  );
  expect(view(mounted).props.userAgent).toBe(agent);
});

test("the bar has Cancel and Done, labelled, and Done waits while a finish runs", () => {
  // Cancel is a symbol button, which Android draws once its image is made (a device check); Done is text on both.
  useThemeKind("ios-glass");
  const { mounted, calls } = window();
  const side = (placement: string) =>
    nodes(mounted.tree, "Stack.Toolbar").find(
      (node) => node.props.placement === placement,
    );
  const [cancel] = nodes(side("left"), "Stack.Toolbar.Button");
  const [done] = nodes(side("right"), "Stack.Toolbar.Button");
  expect(cancel?.props).toMatchObject({
    accessibilityLabel: "Cancel sign-in",
    icon: "xmark",
  });
  expect(done?.props).toMatchObject({
    accessibilityLabel: "Done",
    disabled: false,
    children: "Done",
  });
  (cancel?.props.onPress as () => void)();
  (done?.props.onPress as () => void)();
  expect(calls).toEqual(["cancel", "finish"]);

  useThemeKind("ios-glass");
  const busy = window({ busy: true });
  expect(
    nodes(busy.mounted.tree, "Stack.Toolbar.Button").at(-1)?.props,
  ).toMatchObject({ accessibilityLabel: "Done", disabled: true });
});

test("on Android, Done is a word in the top app bar, which waits while a finish runs", () => {
  useThemeKind("android");
  const { mounted, calls } = window();
  const right = nodes(mounted.tree, "Stack.Toolbar").find(
    (node) => node.props.placement === "right",
  );
  const done = pressable(right, "Done");
  expect(done.props.accessibilityState).toEqual({ disabled: false });
  (done.props.onPress as () => void)();
  expect(calls).toEqual(["finish"]);

  const busy = window({ busy: true });
  const waiting = nodes(busy.mounted.tree, "Stack.Toolbar").find(
    (node) => node.props.placement === "right",
  );
  expect(pressable(waiting, "Done").props.accessibilityState).toEqual({
    disabled: true,
  });
});

test("only the sign-in's own pages open: https on the page's domains, and a frame inside the page is its own business", () => {
  useThemeKind("ios-glass");
  const { mounted } = window();
  const web = view(mounted);
  for (const url of [
    "https://www.instagram.com/accounts/login/",
    "https://www.instagram.com/accounts/login/two_factor?next=/",
    "https://instagram.com/",
    "https://m.facebook.com/login/",
    "https://www.facebook.com/dialog/oauth?x=1",
    "about:blank",
  ])
    expect(admits(web, { url, isTopFrame: true }), url).toBe(true);
  for (const url of [
    "http://www.instagram.com/",
    "https://www.instagram.com.evil.test/",
    "https://evilinstagram.com/",
    "https://www.instagram.com@evil.test/",
    "https://accounts.google.com/o/oauth2/auth",
    "intent://scan/#Intent;scheme=zxing;end",
    "fb-messenger://user/1",
    "instagram://mainfeed",
    "javascript:alert(1)",
    "data:text/html,hi",
    "https://",
  ])
    expect(admits(web, { url, isTopFrame: true }), url).toBe(false);
  // A captcha or widget frame is not a page the person opened.
  expect(
    admits(web, {
      url: "https://www.google.com/recaptcha/",
      isTopFrame: false,
    }),
  ).toBe(true);
});

test("a blocked page says so, and the notice goes when an allowed page opens", () => {
  useThemeKind("ios-glass");
  const { mounted } = window();
  const web = view(mounted);
  expect(text(mounted.tree)).not.toContain("own pages open here");
  admits(web, { url: "https://evil.test/", isTopFrame: true });
  mounted.flush();
  expect(text(mounted.tree)).toContain("Only Instagram's own pages open here.");
  admits(view(mounted), {
    url: "https://www.instagram.com/accounts/login/",
    isTopFrame: true,
  });
  mounted.flush();
  expect(text(mounted.tree)).not.toContain("own pages open here");
});

test("reaching the signed-in address finishes once, after the page settles", () => {
  useThemeKind("ios-glass");
  const { mounted, calls, clock } = window();
  const web = view(mounted);
  // Still signing in: the login page and the steps after it finish nothing.
  navigate(web, "https://www.instagram.com/accounts/login/", false);
  navigate(web, "https://www.instagram.com/accounts/login/two_factor", false);
  navigate(web, "https://www.facebook.com/", false);
  // The signed-in address, while it loads, does not finish either.
  navigate(web, "https://www.instagram.com/", true);
  expect(clock.scheduled).toHaveLength(0);
  navigate(web, "https://www.instagram.com/", false);
  expect(clock.scheduled.map((entry) => entry.ms)).toEqual([SIGN_IN_SETTLE_MS]);
  expect(calls).toEqual([]);
  // The same address again does not ask twice.
  navigate(web, "https://www.instagram.com/", false);
  expect(clock.scheduled).toHaveLength(1);
  clock.advance();
  expect(calls).toEqual(["finish"]);
});

test("a later signed-in address replaces a finish that has not run yet", () => {
  useThemeKind("ios-glass");
  const { mounted, calls, clock } = window();
  const web = view(mounted);
  navigate(web, "https://www.instagram.com/", false);
  navigate(web, "https://www.instagram.com/direct/inbox/", false);
  expect(clock.scheduled.map((entry) => entry.cancelled)).toEqual([
    true,
    false,
  ]);
  clock.advance();
  expect(calls).toEqual(["finish"]);
});

test("the title follows the page's host, and a finish that found no sign-in tries again at the same address", () => {
  useThemeKind("ios-glass");
  const { mounted, calls, clock } = window();
  navigate(view(mounted), "https://m.facebook.com/login/", false);
  mounted.flush();
  expect(nodes(mounted.tree, "Stack.Screen")[0]?.props.options).toMatchObject({
    title: "m.facebook.com",
  });
  navigate(view(mounted), "https://www.instagram.com/", false);
  clock.advance();
  expect(calls).toEqual(["finish"]);
  // The connector answered that the window holds no sign-in yet: the notice shows, and the address counts again.
  mounted.update({
    copy: metaCopy("instagram"),
    step: { ...instagramStep, notice: "not_signed_in" },
    busy: false,
    error: "",
    onFinish: () => calls.push("finish"),
    onCancel: () => calls.push("cancel"),
    scheduler: clock.scheduler,
  });
  mounted.flush();
  expect(text(mounted.tree)).toContain("You're not signed in yet.");
  navigate(view(mounted), "https://www.instagram.com/", false);
  clock.advance();
  expect(calls).toEqual(["finish", "finish"]);
});

test("an error of ours shows in the error colour, before any other notice", () => {
  useThemeKind("ios-glass");
  const { mounted } = window(
    { error: "Could not finish this sign-in" },
    { ...instagramStep, notice: "not_signed_in" },
  );
  expect(text(mounted.tree)).toContain("Could not finish this sign-in");
  expect(text(mounted.tree)).not.toContain("You're not signed in yet.");
  // It is a destructive callout, with its warning glyph; a notice of the page's is not.
  expect(symbols(mounted.tree, "warning")).toHaveLength(1);
  const quiet = window({}, { ...instagramStep, notice: "not_signed_in" });
  expect(text(quiet.mounted.tree)).toContain("You're not signed in yet.");
  expect(symbols(quiet.mounted.tree, "warning")).toHaveLength(0);
});

test("a page that does not load says so and loads afresh on Try again; leaving takes back a finish that was waiting", () => {
  useThemeKind("ios-glass");
  const { mounted, clock } = window();
  const first = view(mounted);
  (first.props.onError as () => void)();
  mounted.flush();
  expect(nodes(mounted.tree, "WebView")).toHaveLength(0);
  expect(text(mounted.tree)).toContain("The page did not load");
  // The reason and its fix take the page's place, with Try again under them.
  expect(text(mounted.tree)).toContain(
    "Check your connection, then try again.",
  );
  (pressable(mounted.tree, "Try again").props.onPress as () => void)();
  mounted.flush();
  expect(nodes(mounted.tree, "WebView")).toHaveLength(1);
  // A server error on the page counts as a page that did not load, a missing page does not.
  const http = view(mounted).props.onHttpError as (
    event: r<{
      nativeEvent: { statusCode: number };
    }>,
  ) => void;
  http({ nativeEvent: { statusCode: 404 } });
  mounted.flush();
  expect(nodes(mounted.tree, "WebView")).toHaveLength(1);
  http({ nativeEvent: { statusCode: 503 } });
  mounted.flush();
  expect(nodes(mounted.tree, "WebView")).toHaveLength(0);

  const leaving = window();
  leaving.mounted.flush();
  navigate(view(leaving.mounted), "https://www.instagram.com/", false);
  leaving.mounted.unmount();
  expect(leaving.clock.scheduled).toHaveLength(1);
  expect(leaving.clock.scheduled.every((entry) => entry.cancelled)).toBe(true);
  expect(clock.scheduled).toHaveLength(0);
});
