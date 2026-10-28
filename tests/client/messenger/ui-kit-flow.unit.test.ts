import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createElement,
  decorations,
  draw,
  env,
  everyNode,
  modifiersOf,
  mount,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
  rawText,
} from "./ui.support";
import { transitions } from "./navigation.support";
import { warmRoles } from "./ui-glyph.support";
import { kitModule, words } from "./ui-kit.support";

// The flow templates with UL-24's variants: FlowPage's Skip, own back and
// way back from a stack it opened, its native-form mode with a lead block,
// its pages with the page indicator, and its footnote; the welcome's
// BrandPage with the shared sign-in buttons (DC-29); the web page a sign-in
// opens; and the flow's stack. These pin the rules, not a look.

// The web view is the platform's: drawn here as a plain element that keeps its props.
await mock.module(
  realpathSync(
    Bun.resolveSync(
      "react-native-webview",
      fileURLToPath(
        new URL(
          "../../../packages/client/messenger/src/ui/screens/WebPage.tsx",
          import.meta.url,
        ),
      ),
    ),
  ),
  () => ({ WebView: "WebView" }),
);

const screens = await kitModule("screens/index.ts");
const FlowPage = screens.FlowPage as Component;
const FlowStack = screens.FlowStack as Component;
const BrandPage = screens.BrandPage as Component;
const WebPage = screens.WebPage as Component;
const patterns = await kitModule("patterns/index.ts");
const SignInProviders = patterns.SignInProviders as Component;
const lists = await kitModule("lists/index.ts");
const FormSection = lists.FormSection as Component;
const FormRow = lists.FormRow as Component;

const noop = () => undefined;

function onPlatform(kind: ThemeKind) {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
}

/** The options the page gave its route, merged in the order it declared them. */
function barOf(tree: unknown): Record<string, unknown> {
  return Object.assign(
    {},
    ...nodes(tree, "Stack.Screen").map(
      (node: r<Node>) => node.props.options as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;
}

/** The bar items declared on one side of the native bar. */
function toolbar(tree: unknown, placement: "left" | "right"): Node | undefined {
  return nodes(tree, "Stack.Toolbar").find(
    (node: r<Node>) => node.props.placement === placement,
  );
}

const PAGE = {
  title: "Link Your Chat Apps",
  subtitle: "Pick the apps you chat on.",
  action: { primary: { label: "Continue", onPress: noop } },
};

test("Skip is a text action at the bar's trailing side, worded by the kit for every flow page (AD0-78), and a page without one declares no bar items", () => {
  onPlatform("ios");
  const skipped: string[] = [];
  const tree = draw(FlowPage, {
    ...PAGE,
    skip: { onPress: () => skipped.push("skip") },
  });
  const [skip] = nodes(toolbar(tree, "right"), "Stack.Toolbar.Button");
  expect(text(skip)).toBe("Skip");
  (skip?.props.onPress as () => void)();
  expect(skipped).toEqual(["skip"]);
  const plain = draw(FlowPage, PAGE);
  expect(toolbar(plain, "right")).toBeUndefined();
  expect(toolbar(plain, "left")).toBeUndefined();
});

test("a page opened on its own as its stack's first has a way back on iOS; in a flow, or on Android, the system's back serves", async () => {
  onPlatform("ios");
  env.native.routes.length = 0;
  const backOf = (tree: unknown) =>
    nodes(toolbar(tree, "left"), "Stack.Toolbar.Button")[0];
  env.native.stack = { index: 0, canGoBack: true };
  const opened = draw(FlowPage, { ...PAGE, opened: true });
  expect(backOf(opened)?.props).toMatchObject({ accessibilityLabel: "Back" });
  (backOf(opened)?.props.onPress as () => void)();
  expect(env.native.routes).toEqual(["back"]);
  // The system's back stays: the page is its stack's root, so it has none to replace.
  expect(barOf(opened).headerBackVisible).toBeUndefined();
  env.native.stack = { index: 2, canGoBack: true };
  expect(backOf(draw(FlowPage, { ...PAGE, opened: true }))).toBeUndefined();
  env.native.stack = { index: 0, canGoBack: true };
  expect(backOf(draw(FlowPage, PAGE))).toBeUndefined();
  onPlatform("android");
  await warmRoles(["back"], env.theme.color.text.primary);
  expect(backOf(draw(FlowPage, { ...PAGE, opened: true }))).toBeUndefined();
  env.native.stack = { index: 1, canGoBack: true };
  onPlatform("ios");
});

test("a page of native groups is a native form: its first block holds the words, the picture and the lead block, the groups follow, then the footnote", () => {
  const page = {
    ...PAGE,
    form: true,
    illustration: createElement("View", { testID: "art" }),
    lead: createElement("View", { testID: "photo" }),
    note: "Your logins stay on this phone.",
    children: createElement(FormSection, {
      children: createElement(FormRow, { title: "WhatsApp" }),
    }),
  };
  onPlatform("ios");
  const ios = draw(FlowPage, page);
  // The form is the page's scroll view, so the page has none of its own.
  expect(nodes(ios, "ScrollView")).toHaveLength(0);
  const sections = nodes(nodes(ios, "Form")[0], "Section");
  const lead = sections[0];
  expect(text(lead)).toContain("Pick the apps you chat on.");
  const ids = nodes(lead, "View").map((node: r<Node>) => node.props.testID);
  expect(ids).toContain("art");
  expect(ids).toContain("photo");
  expect(text(sections[1])).toContain("WhatsApp");
  // The footnote is the form's last block, after the groups (the end room aside).
  const noteAt = sections.findIndex((section: r<Node>) =>
    text(section).includes("Your logins stay on this phone."),
  );
  expect(noteAt).toBeGreaterThan(1);
  // The picture is decoration; the lead block is not.
  const art = nodes(lead, "View").find(
    (node: r<Node>) => text(node) === "" && node.props.accessible === false,
  );
  expect(art).toBeDefined();
  onPlatform("android");
  const android = draw(FlowPage, page);
  const [list] = nodes(android, "LazyColumn");
  // Android's first block starts with the page's large title.
  expect(text(nodes(list, "Text")[0])).toBe("Link Your Chat Apps");
  expect(nodes(list, "ListItem")).toHaveLength(1);
  onPlatform("ios");
});

test("plain content keeps the page's scroll view, with the footnote after the content", () => {
  onPlatform("android");
  const tree = draw(FlowPage, {
    ...PAGE,
    note: "We never message your contacts.",
    children: "The content",
  });
  expect(nodes(tree, "Form")).toHaveLength(0);
  const [scroll] = nodes(tree, "ScrollView");
  const all = text(scroll);
  expect(all.indexOf("The content")).toBeLessThan(
    all.indexOf("We never message your contacts."),
  );
  onPlatform("ios");
});

test("a page that rests at its end scrolls there when it is over by more than the area's fade, until the person scrolls (LT-7); another page, or a page that nearly fits, stays at its top", () => {
  onPlatform("ios");
  const scrolled: unknown[] = [];
  const scroller = {
    scrollToEnd: (options: unknown) => scrolled.push(options),
  };
  const scrollOf = (tree: unknown) => {
    const [scroll] = nodes(tree, "ScrollView");
    if (scroll === undefined) throw new Error("No scroll view");
    (scroll.props.ref as { current: unknown }).current = scroller;
    return scroll;
  };
  const laidOut = (tree: unknown, viewport: number) =>
    (scrollOf(tree).props.onLayout as (event: unknown) => void)({
      nativeEvent: { layout: { width: 400, height: viewport } },
    });
  const grown = (tree: unknown, content: number) =>
    (
      scrollOf(tree).props.onContentSizeChange as (w: number, h: number) => void
    )(400, content);
  const rests = draw(FlowPage, { ...PAGE, restAtEnd: true, children: "Facts" });
  laidOut(rests, 800);
  grown(rests, 810);
  expect(scrolled).toHaveLength(0);
  grown(rests, 1000);
  expect(scrolled).toEqual([{ animated: false }]);
  grown(rests, 1010);
  expect(scrolled).toHaveLength(2);
  (scrollOf(rests).props.onScrollBeginDrag as () => void)();
  grown(rests, 1100);
  expect(scrolled).toHaveLength(2);
  const top = draw(FlowPage, { ...PAGE, children: "Facts" });
  laidOut(top, 800);
  grown(top, 1000);
  expect(scrolled).toHaveLength(2);
});

test("a page that rests at its end has its bar inline from the pass that scrolls it to its end, and the large title back when its push ends (UL-73 CONSENT-3); a page that stays at its top, or Android, keeps the bar as declared", () => {
  const scroller = { scrollToEnd: noop };
  const opened = (props: r<Record<string, unknown>>) => {
    const page = mount(FlowPage, props);
    page.flush();
    const [scroll] = nodes(page.tree, "ScrollView");
    if (scroll === undefined) throw new Error("No scroll view");
    (scroll.props.ref as { current: unknown }).current = scroller;
    const layout = scroll.props.onLayout as (event: unknown) => void;
    layout({ nativeEvent: { layout: { width: 400, height: 800 } } });
    const grow = scroll.props.onContentSizeChange as (
      w: number,
      h: number,
    ) => void;
    return { page, grow, scroll };
  };
  const large = (page: r<{ tree: unknown }>) =>
    barOf(page.tree).headerLargeTitleEnabled;
  onPlatform("ios");
  transitions.clear();
  const rests = opened({ ...PAGE, restAtEnd: true, children: "Facts" });
  expect(large(rests.page)).toBe(true);
  rests.grow(400, 1000);
  rests.page.flush();
  expect(large(rests.page)).toBe(false);
  transitions.get("transitionEnd")?.({});
  rests.page.flush();
  expect(large(rests.page)).toBe(true);
  // Once its push has ended a page that comes to its end keeps the bar as it is: nothing rides in.
  rests.grow(400, 1100);
  rests.page.flush();
  expect(large(rests.page)).toBe(true);
  transitions.clear();
  const fits = opened({ ...PAGE, restAtEnd: true, children: "Facts" });
  fits.grow(400, 810);
  fits.page.flush();
  expect(large(fits.page)).toBe(true);
  // At a large text size the page is taken to rest at its end before it is laid out, so its first render is inline.
  env.window.fontScale = 1.353;
  transitions.clear();
  const large353 = opened({ ...PAGE, restAtEnd: true, children: "Facts" });
  expect(large(large353.page)).toBe(false);
  large353.grow(400, 1000);
  large353.page.flush();
  expect(large(large353.page)).toBe(false);
  transitions.clear();
  const roomy = opened({ ...PAGE, restAtEnd: true, children: "Facts" });
  roomy.grow(400, 700);
  roomy.page.flush();
  expect(large(roomy.page)).toBe(true);
  env.window.fontScale = 1;
  onPlatform("android");
  const android = opened({ ...PAGE, restAtEnd: true, children: "Facts" });
  android.grow(400, 1000);
  android.page.flush();
  expect(barOf(android.page.tree).headerLargeTitleEnabled).toBeUndefined();
  onPlatform("ios");
});

const PAGES = [
  { subtitle: "One list for every app." },
  { subtitle: "Memories that help." },
  { subtitle: "Private by design." },
];

test("pages sit side by side in a paging scroll view, one page heard at a time, with the page indicator over the action and a dot or a swipe moving them", () => {
  onPlatform("ios");
  const went: number[] = [];
  const page = {
    ...PAGE,
    title: "One Inbox",
    pages: {
      items: PAGES,
      current: 0,
      onChange: (to: number) => went.push(to),
    },
  };
  const shown = mount(FlowPage, page);
  const pager = nodes(shown.tree, "ScrollView").find(
    (node: r<Node>) => node.props.horizontal === true,
  )!;
  expect(pager.props.pagingEnabled).toBe(true);
  const slides = nodes(pager, "View").filter(
    (node: r<Node>) =>
      styleOf(node).width !== undefined &&
      styleOf(node).paddingHorizontal !== undefined,
  );
  expect(slides.map((slide: r<Node>) => text(slide))).toEqual(
    PAGES.map((each) => each.subtitle),
  );
  expect(slides[0]?.props.accessibilityElementsHidden).toBeUndefined();
  expect(slides[1]?.props.accessibilityElementsHidden).toBe(true);
  // The dots come after the content and after the action area, so they are drawn over the area's fade, not under it.
  const order = everyNode(shown.tree).map((node: r<Node>) =>
    String(node.props.accessibilityRole ?? node.type),
  );
  expect(order.indexOf("tablist")).toBeGreaterThan(order.indexOf("ScrollView"));
  expect(order.indexOf("tablist")).toBeGreaterThan(
    order.indexOf("SwiftButton"),
  );
  const third = nodes(shown.tree, "Pressable").find(
    (node: r<Node>) => node.props.accessibilityLabel === "Page 3 of 3",
  );
  (third?.props.onPress as () => void)();
  (pager.props.onScrollBeginDrag as () => void)();
  (pager.props.onMomentumScrollEnd as (event: unknown) => void)({
    nativeEvent: { contentOffset: { x: Number(styleOf(slides[0]!).width) } },
  });
  expect(went).toEqual([2, 1]);
});

test("the welcome has no bar, the lockup in the middle and its block at the foot", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const tree = draw(BrandPage, { children: "Sign-in buttons" });
    expect(barOf(tree)).toMatchObject({ headerShown: false });
    const lockup = nodes(tree, "View").find(
      (node: r<Node>) => node.props.accessibilityLabel === "telephone.computer",
    );
    expect(styleOf(lockup!).height).toBe(120);
    // The lockup comes first, and the page's block is the last view, at the foot.
    const views = nodes(tree, "View");
    expect(views.indexOf(lockup!)).toBeLessThan(views.length - 1);
    expect(text(views.at(-1))).toBe("Sign-in buttons");
    expect(decorations(tree)).toEqual([]);
  }
  onPlatform("ios");
});

test("the sign-in buttons: the terms with both pages as links, Apple where the phone has it, Google or why not, and the wait holds them", () => {
  onPlatform("ios");
  const chosen: string[] = [];
  const opened: string[] = [];
  const tree = draw(SignInProviders, {
    providers: { apple: true, google: true },
    signingIn: false,
    onChoose: (provider: string) => chosen.push(provider),
    legal: { onOpen: (page: string) => opened.push(page) },
  });
  expect(words(tree)).toContain("By continuing you agree to the");
  const links = everyNode(tree).filter(
    (node: r<Node>) => node.props.accessibilityRole === "link",
  );
  // Each link's words are tied with no-break spaces, so a link never breaks across lines (AD0-97).
  expect(links.map((link: r<Node>) => rawText(link))).toEqual([
    "Terms\u00A0of\u00A0Service",
    "Privacy\u00A0Policy",
  ]);
  for (const link of links) (link.props.onPress as () => void)();
  expect(opened).toEqual(["terms", "privacy"]);
  const [apple] = nodes(tree, "AppleAuthenticationButton");
  (apple?.props.onPress as () => void)();
  const [google] = nodes(tree, "SwiftButton");
  (google?.props.onPress as () => void)();
  expect(chosen).toEqual(["apple", "google"]);
  const waiting = draw(SignInProviders, {
    providers: { apple: false, google: false },
    signingIn: true,
    onChoose: noop,
  });
  expect(words(waiting)).toContain("Signing in…");
  expect(words(waiting)).toContain("Google is not available in this build.");
  expect(nodes(waiting, "AppleAuthenticationButton")).toHaveLength(0);
  const held = draw(SignInProviders, {
    providers: { apple: false, google: true },
    signingIn: true,
    onChoose: noop,
  });
  // The wait holds the button as it is (never dimmed, AD0-10): it keeps its look and takes no press.
  const [still] = nodes(held, "SwiftButton");
  expect(
    modifiersOf(still!).filter((modifier) => modifier.$type === "disabled"),
  ).toEqual([]);
  (still?.props.onPress as () => void)();
  expect(chosen).toEqual(["apple", "google"]);
});

const WEB = {
  title: "www.instagram.com",
  source: { url: "https://www.instagram.com/accounts/login/" },
  reloads: 0,
  close: { label: "Cancel sign-in", onPress: noop },
  done: { label: "Done", onPress: noop },
  admit: () => true,
  onNavigated: noop,
  onLoadError: noop,
};

test("a web page is titled by its host with no large title and no back, the close glyph leading and Done trailing", () => {
  onPlatform("ios");
  const done: string[] = [];
  const tree = draw(WebPage, {
    ...WEB,
    done: { label: "Done", onPress: () => done.push("done") },
  });
  expect(barOf(tree)).toMatchObject({
    title: "www.instagram.com",
    headerLargeTitleEnabled: false,
    headerBackVisible: false,
    gestureEnabled: false,
  });
  // The bar is the page's own tone, with no divider: the system's white bar over a grey page read as a stray band (AD0-51).
  const page = nodes(tree, "WebView")[0]?.props.style as {
    backgroundColor: unknown;
  };
  expect(barOf(tree)).toMatchObject({
    headerTransparent: false,
    headerStyle: { backgroundColor: page.backgroundColor },
    headerShadowVisible: false,
  });
  const [close] = nodes(toolbar(tree, "left"), "Stack.Toolbar.Button");
  expect(close?.props.accessibilityLabel).toBe("Cancel sign-in");
  const [finish] = nodes(toolbar(tree, "right"), "Stack.Toolbar.Button");
  (finish?.props.onPress as () => void)();
  expect(done).toEqual(["done"]);
  expect(nodes(tree, "WebView")[0]?.props.source).toEqual({
    uri: "https://www.instagram.com/accounts/login/",
  });
});

test("a web page that did not load says why in place of the page, with its way to try again; a notice sits over the page", () => {
  onPlatform("android");
  const retried: string[] = [];
  const failed = draw(WebPage, {
    ...WEB,
    notice: { text: "Something of ours failed.", tone: "destructive" },
    failed: {
      title: "The page did not load",
      body: "Check your connection, then try again.",
      action: { label: "Try again", onPress: () => retried.push("retry") },
    },
  });
  expect(nodes(failed, "WebView")).toHaveLength(0);
  expect(words(failed)).toContain("Something of ours failed.");
  expect(words(failed)).toContain("The page did not load");
  // On Android the button is the Material module's, its label a prop.
  const button = everyNode(failed).find(
    (node: r<Node>) =>
      (node.props.label === "Try again" || text(node).includes("Try again")) &&
      typeof (node.props.onButtonPress ?? node.props.onClick) === "function",
  );
  ((button?.props.onButtonPress ?? button?.props.onClick) as () => void)();
  expect(retried).toEqual(["retry"]);
  onPlatform("ios");
});

test("the flow's stack declares each route with its title (a page with no bar has none from its first frame), the back chevron alone on iOS", () => {
  onPlatform("ios");
  const tree = draw(FlowStack, {
    routes: [
      { name: "index", title: "All Your Chats", bar: "none" },
      { name: "about-you", title: "About You" },
    ],
  });
  const [stack] = nodes(tree, "Stack");
  expect(stack?.props.screenOptions).toMatchObject({
    headerLargeTitleEnabled: true,
    headerBackButtonDisplayMode: "minimal",
  });
  expect(
    nodes(tree, "Stack.Screen").map((node: r<Node>) => node.props.options),
  ).toEqual([
    { title: "All Your Chats", headerShown: false },
    { title: "About You" },
  ]);
  // A page whose steps cannot be gone back to (a new Space's gift) has no back button and no swipe.
  const final = draw(FlowStack, {
    routes: [{ name: "gift", title: "Welcome", back: false }],
  });
  expect(nodes(final, "Stack.Screen")[0]?.props.options).toEqual({
    title: "Welcome",
    headerBackVisible: false,
    gestureEnabled: false,
  });
  onPlatform("android");
  const android = draw(FlowStack, { routes: [{ name: "index", title: "A" }] });
  expect(nodes(android, "Stack")[0]?.props.screenOptions).toMatchObject({
    headerTitle: "",
    headerShadowVisible: false,
  });
  onPlatform("ios");
});

test("the flow's first page closes it from the bar's leading side, and quiet actions sit in the bar's overflow menu after the text action", async () => {
  onPlatform("ios");
  const done: string[] = [];
  const tree = draw(FlowPage, {
    ...PAGE,
    close: () => done.push("close"),
    skip: { onPress: () => done.push("skip") },
    menu: {
      items: [{ key: "restore", label: "Restore purchase" }],
      onSelect: (key: string) => done.push(key),
    },
  });
  const [close] = nodes(toolbar(tree, "left"), "Stack.Toolbar.Button");
  expect(close?.props.accessibilityLabel).toBe("Close");
  (close?.props.onPress as () => void)();
  const right = toolbar(tree, "right");
  expect(text(nodes(right, "Stack.Toolbar.Button")[0])).toBe("Skip");
  const [menu] = nodes(right, "Stack.Toolbar.Menu");
  expect(menu?.props.accessibilityLabel).toBe("More options");
  const [restore] = nodes(menu, "Stack.Toolbar.MenuAction");
  expect(text(restore)).toBe("Restore purchase");
  (restore?.props.onPress as () => void)();
  expect(done).toEqual(["close", "restore"]);
  onPlatform("android");
  await warmRoles(["close", "more", "check"], env.theme.color.text.primary);
  expect(words(draw(FlowPage, { ...PAGE, close: noop }))).toContain("Continue");
  onPlatform("ios");
});

test("an explanation sits in a callout under the content (§0 R-10), in a plain page and in a native form", () => {
  const callout = { icon: "lock", body: "Only the memories are kept." };
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const plain = text(
      draw(FlowPage, { ...PAGE, callout, children: "The field" }),
    );
    expect(plain.indexOf("The field")).toBeLessThan(
      plain.indexOf("Only the memories are kept."),
    );
    const form = draw(FlowPage, {
      ...PAGE,
      form: true,
      callout,
      children: createElement(FormSection, {
        children: createElement(FormRow, { title: "Space name" }),
      }),
    });
    const all = text(form);
    expect(all.indexOf("Space name")).toBeLessThan(
      all.indexOf("Only the memories are kept."),
    );
  }
  onPlatform("ios");
});

test("a picker page pins its title and step over the picker's list, which alone scrolls; iOS draws the bar opaque so the page starts under it", () => {
  const picker = {
    items: [{ key: "a", name: "Aisha", group: "A" }],
    selected: [],
    onChange: noop,
    help: "Your Space makes its memories from the chats you pick here.",
    search: { value: "", onChange: noop, placeholder: "Search chats" },
  };
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const tree = draw(FlowPage, {
      ...PAGE,
      title: "Choose Chats",
      step: { step: 1, count: 4 },
      picker,
    });
    expect(
      nodes(tree, "ScrollView").filter(
        (node: r<Node>) => node.props.horizontal !== true,
      ),
    ).toHaveLength(0);
    expect(nodes(tree, "FlashList")).toHaveLength(1);
    const all = text(tree);
    expect(all.indexOf("Step 1 of 4")).toBeLessThan(
      all.indexOf("Your Space makes its memories"),
    );
    expect(words(tree)).toContain("Continue");
    if (kind === "ios") expect(barOf(tree).headerTransparent).toBe(false);
    else expect(all).toContain("Choose Chats");
  }
  onPlatform("ios");
  expect(barOf(draw(FlowPage, PAGE)).headerTransparent).toBe(true);
});
