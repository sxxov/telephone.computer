import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  decorations,
  draw,
  env,
  everyNode,
  loadSource,
  modifiersOf,
  nodes,
  symbols,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import "./first-run-ui.support";
import { formRows, said } from "./form-rows.support";
import {
  e164,
  initialStage,
  reduceStage,
} from "../../../packages/client/messenger/src/features/connections/whatsapp-stages";
import { BEFORE_NOTE } from "../../../packages/client/messenger/src/features/connections/pairing-display-copy";

// The first run's screens that only draw (UI-08): their pages, the states they
// show and what each button does. Screens with hooks are covered through the
// state machines they dispatch to (first-run, whatsapp-stages, link-apps).

const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
// Copy code reads the clipboard through a mutation; here it is a row button that records the code it was asked to copy.
const copied: string[] = [];
await mock.module(
  source("features/connections/components/copy-code.ts"),
  () => ({
    useCopyCode: (code: string) => ({
      label: "Copy code",
      icon: "copy",
      onPress: () => copied.push(code),
    }),
  }),
);

const PairingCode = await loadSource(
  "features/connections/components/PairingCode.tsx",
  "PairingCode",
);
const WhatsAppCodeStage = await loadSource(
  "features/connections/components/WhatsAppCodeStage.tsx",
  "WhatsAppCodeStage",
);
const WhatsAppBeforeStage = await loadSource(
  "features/connections/components/WhatsAppBeforeStage.tsx",
  "WhatsAppBeforeStage",
);
const WhatsAppNumberStage = await loadSource(
  "features/connections/components/WhatsAppNumberStage.tsx",
  "WhatsAppNumberStage",
);
const MetaIntroPage = await loadSource(
  "features/connections/components/MetaPages.tsx",
  "MetaIntroPage",
);
const MetaLinkedPage = await loadSource(
  "features/connections/components/MetaPages.tsx",
  "MetaLinkedPage",
);
const MetaEndedPage = await loadSource(
  "features/connections/components/MetaPages.tsx",
  "MetaEndedPage",
);
const art = Object.fromEntries(
  await Promise.all(
    [
      "WelcomeArt",
      "InboxArt",
      "MemoryArt",
      "PrivacyArt",
      "FirstSpaceArt",
      "AllSetArt",
      "NotificationArt",
    ].map(
      async (name) =>
        [
          name,
          await loadSource("features/auth/components/Illustrations.tsx", name),
        ] as const,
    ),
  ),
);
const LinkedArt = await loadSource(
  "features/connections/components/LinkedArt.tsx",
  "LinkedArt",
);
const copy = (await import(source("features/connections/meta-copy.ts"))) as {
  metaCopy: (network: string) => unknown;
};

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios-glass", "ios-opaque", "android"];

/** The title a page gives the system's bar. */
function titleOf(tree: unknown): string {
  return (nodes(tree, "Stack.Screen")[0]?.props.options as { title: string })
    .title;
}

/** The page's primary button, the last pressable on it. */
function primary(tree: unknown): Node {
  const all = nodes(tree, "Pressable");
  return all[all.length - 1]!;
}

test("the code is selectable text in a fixed-width face, sized by its text style and spoken character by character", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const tree = draw(PairingCode, { code: "K7Q2-9XMB" });
    const [outer] = nodes(tree, "View");
    expect(outer?.props).toMatchObject({
      accessible: true,
      accessibilityRole: "text",
      accessibilityLabel: "Link code K 7 Q 2, 9 X M B",
    });
    const [code] = nodes(tree, "Text");
    expect(text(code)).toBe("K7Q2-9XMB");
    expect(code?.props.selectable).toBe(true);
    // A text style, not a fixed tile: the role follows Dynamic Type on iOS and the text size on Android.
    expect(code?.props.dynamicTypeRamp).toBe(env.theme.ramp.largeTitle);
    expect(styleOf(code!)).toMatchObject({
      fontFamily: kind === "android" ? "monospace" : "Menlo",
      fontSize: env.theme.type.largeTitle.fontSize,
    });
    // Nothing around the characters has a fixed width or height.
    expect(
      everyNode(tree).filter(
        (node) =>
          styleOf(node).width !== undefined ||
          styleOf(node).height !== undefined,
      ),
    ).toEqual([]);
    expect(decorations(tree)).toEqual([]);
  }
});

const CODE_STAGE = {
  onBack: noop,
  onOpenWhatsApp: noop,
  onNewCode: noop,
  onOpenSettings: noop,
  onContinue: noop,
};

test("waiting for WhatsApp: the code with its countdown and Copy code, the steps, the wait, and Open WhatsApp", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    onOpenWhatsApp: () => calls.push("open"),
    onNewCode: () => calls.push("new"),
    view: {
      kind: "waiting",
      code: "K7Q2-9XMB",
      remainingMs: 161_000,
      note: null,
      presentation: "live_activity",
    },
  });
  const page = said(tree);
  expect(titleOf(tree)).toBe("Enter This Code");
  expect(page).toContain("Expires in 2:41");
  expect(page).toContain("Waiting for WhatsApp…");
  expect(page).toContain("We move on as soon as the link goes through.");
  expect(page).toContain("Tap Link with phone number instead");
  expect(page).toContain(
    "A Live Activity shows this code on your Lock Screen, and in the Dynamic Island on iPhones that have one.",
  );
  // Copy code is the button at the end of the countdown's row, and copies this code.
  copied.length = 0;
  (pressable(tree, "Copy code").props.onPress as () => void)();
  expect(copied).toEqual(["K7Q2-9XMB"]);
  expect(symbols(tree, "timer")).toHaveLength(1);
  expect(
    formRows(tree).filter((row) => row.label.startsWith("Step ")),
  ).toHaveLength(4);
  (pressable(tree, "Get a new code").props.onPress as () => void)();
  (primary(tree).props.onPress as () => void)();
  expect(calls).toEqual(["new", "open"]);
  expect(primary(tree).props.accessibilityLabel).toBe("Open WhatsApp");
  // Back steps back through the stages: it is the bar's own button, with the system's back replaced.
  const [back] = nodes(tree, "Stack.Toolbar.Button");
  expect(back?.props.accessibilityLabel).toBe("Back");
  expect(nodes(tree, "Stack.Screen")[0]?.props.options).toMatchObject({
    title: "Enter This Code",
    headerBackVisible: false,
  });
  // The wait is the system's spinner with its words, not a clock icon.
  expect(nodes(tree, "ProgressView")).toHaveLength(1);
  expect(symbols(tree, "clock")).toHaveLength(0);
});

test("on Android the wait says Open WhatsApp from here and a floating window keeps the code in view", () => {
  useThemeKind("android");
  const tree = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    view: {
      kind: "waiting",
      code: "K7Q2-9XMB",
      remainingMs: 5_000,
      note: "WhatsApp is not installed on this phone",
      presentation: "picture_in_picture",
    },
  });
  expect(said(tree)).toContain("WhatsApp is not installed on this phone");
  // The window opens only through the in-app Open WhatsApp button, and the copy says so.
  expect(said(tree)).toContain(
    "Open WhatsApp from here and a small floating window keeps this code in view.",
  );
  expect(said(tree)).toContain("Expires in 0:05");
  expect(said(tree)).not.toContain("Dynamic Island");
});

// NU-14: the wait says where the platform put the code, and when it put it nowhere it says so.
test("the wait says what the platform did with the code, and never promises a window it did not draw", () => {
  const waiting = (presentation: string | null) => ({
    kind: "waiting",
    code: "K7Q2-9XMB",
    remainingMs: 60_000,
    note: null,
    presentation,
  });
  const page = (kind: ThemeKind, presentation: string | null) => {
    useThemeKind(kind);
    return said(
      draw(WhatsAppCodeStage, { ...CODE_STAGE, view: waiting(presentation) }),
    );
  };
  // Android's notification fallback is named as a notification, not a window.
  const notified = page("android", "notification");
  expect(notified).toContain("a notification shows this code");
  expect(notified).not.toContain("floating window");
  // Nothing was shown. The cause differs (Live Activities off or refused, no picture-in-picture
  // and no notifications, a call that failed), so the words name none: copy the code first.
  for (const kind of ["ios-glass", "android"] as const) {
    const none = page(kind, "none");
    expect(none).toContain(
      "Nothing can show this code while you're in WhatsApp. Copy it before you open WhatsApp.",
    );
    for (const cause of ["are off", "turned off", "Dynamic Island", "floating"])
      expect(none).not.toContain(cause);
  }
  // Before the platform answers, nothing is promised; the code and its checklist still show.
  for (const kind of ["ios-glass", "android"] as const) {
    const waitingText = page(kind, null);
    expect(waitingText).toContain("Waiting for WhatsApp…");
    for (const promise of [
      "Dynamic Island",
      "Live Activity",
      "floating window",
      "notification shows",
      "Nothing can show",
      "While you're in WhatsApp",
    ])
      expect(waitingText).not.toContain(promise);
  }
  // The Copy button is still there to take the code to WhatsApp.
  copied.length = 0;
  (
    pressable(
      draw(WhatsAppCodeStage, { ...CODE_STAGE, view: waiting("none") }),
      "Copy code",
    ).props.onPress as () => void
  )();
  expect(copied).toEqual(["K7Q2-9XMB"]);
});

test("while the code is requested the button waits; an expired code offers a new one; a failure says why and offers one", () => {
  useThemeKind("ios-glass");
  const requesting = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    view: { kind: "requesting" },
  });
  expect(said(requesting)).toContain("Asking WhatsApp for your code…");
  expect(primary(requesting).props.accessibilityState).toEqual({
    disabled: true,
  });
  expect(primary(requesting).props.accessibilityLabel).toBe(
    "Getting your code…",
  );
  const requested: string[] = [];
  const expired = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    onNewCode: () => requested.push("new"),
    view: { kind: "expired" },
  });
  expect(said(expired)).toContain("This code has expired");
  expect(primary(expired).props.accessibilityLabel).toBe("Get a new code");
  (primary(expired).props.onPress as () => void)();
  expect(requested).toEqual(["new"]);
  const failed = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    view: {
      kind: "failed",
      message: "WhatsApp says there were too many attempts. Try again later.",
    },
  });
  expect(said(failed)).toContain("WhatsApp could not link");
  expect(said(failed)).toContain("too many attempts");
  expect(() => pressable(failed, "Copy code")).toThrow();
});

test("linked: the page says WhatsApp is linked, draws its picture, and Continue returns to the apps", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    onContinue: () => calls.push("continue"),
    view: { kind: "linked" },
  });
  expect(titleOf(tree)).toBe("WhatsApp Linked");
  expect(said(tree)).toContain(
    "Your WhatsApp chats will start showing up in a moment.",
  );
  expect(symbols(tree, "check").length).toBeGreaterThan(0);
  (pressable(tree, "Continue").props.onPress as () => void)();
  expect(calls).toEqual(["continue"]);
  // The page has no back button of its own once linked: there is nothing to undo.
  expect(nodes(tree, "Stack.Toolbar.Button")).toHaveLength(0);
});

test("Before You Switch lists the six steps with the right Settings step for the phone, and Get my code asks for the code", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(WhatsAppBeforeStage, {
    onBack: noop,
    onGetCode: () => calls.push("code"),
  });
  const page = said(tree);
  expect(titleOf(tree)).toBe("Before You Switch");
  const steps = formRows(tree).filter((row) => row.label.startsWith("Step "));
  expect(steps.map((step) => step.label.slice(0, 6))).toEqual([
    "Step 1",
    "Step 2",
    "Step 3",
    "Step 4",
    "Step 5",
    "Step 6",
  ]);
  expect(page).toContain("It is at the bottom right.");
  expect(page).toContain("Face ID or your passcode");
  // Nothing has asked the platform where the code can be seen yet, so no window is promised.
  expect(page).toContain(BEFORE_NOTE);
  for (const promise of ["Dynamic Island", "floating", "Live Activity"])
    expect(page).not.toContain(promise);
  (pressable(tree, "Get my code").props.onPress as () => void)();
  expect(calls).toEqual(["code"]);
  useThemeKind("android");
  const android = text(
    draw(WhatsAppBeforeStage, { onBack: noop, onGetCode: noop }),
  );
  expect(android).toContain("It is in the three-dot menu at the top right.");
  expect(android).toContain(BEFORE_NOTE);
  expect(android).not.toContain("floating");
});

test("the number page lists the three stages, offers the country as a picker and the number as a field, and Continue waits for a valid number", () => {
  useThemeKind("ios-glass");
  const dispatched: unknown[] = [];
  const malaysia = { region: "MY", name: "Malaysia", dial: "60" };
  const tree = draw(WhatsAppNumberStage, {
    state: {
      stage: "number",
      country: malaysia,
      national: "",
      requesting: false,
    },
    dispatch: (action: unknown) => dispatched.push(action),
    valid: false,
  });
  const page = said(tree);
  for (const stage of ["Your number", "Open WhatsApp", "Enter the code"])
    expect(page).toContain(stage);
  expect(page).toContain("We never message your contacts.");
  expect(primary(tree).props.accessibilityState).toEqual({ disabled: true });
  // The system's own back leaves the link: the first stage has no back of its own.
  expect(nodes(tree, "Stack.Screen")[0]?.props.options).toEqual({
    title: "Link WhatsApp",
  });
  const [picker] = nodes(tree, "Picker");
  expect(picker?.props).toMatchObject({
    label: "Country code",
    selection: "MY",
  });
  (picker?.props.onSelectionChange as (region: string) => void)("SG");
  const [input] = nodes(tree, "SwiftTextField");
  expect(input?.props).toMatchObject({
    placeholder: "12-345 6789",
    maxLength: 20,
  });
  (input?.props.onTextChange as (value: string) => void)("12-345 6789");
  expect(dispatched).toEqual([
    {
      type: "country",
      country: { region: "SG", name: "Singapore", dial: "65" },
    },
    { type: "typed", text: "12-345 6789" },
  ]);
  // The return key goes on only once the number is valid.
  expect(
    modifiersOf(input!).some((modifier) => modifier.$type === "onSubmit"),
  ).toBe(false);
  const valid = draw(WhatsAppNumberStage, {
    state: {
      stage: "number",
      country: malaysia,
      national: "123456789",
      requesting: false,
    },
    dispatch: (action: unknown) => dispatched.push(action),
    valid: true,
  });
  (primary(valid).props.onPress as () => void)();
  expect(dispatched.at(-1)).toEqual({ type: "continue" });
  const [typed] = nodes(valid, "SwiftTextField");
  expect(modifiersOf(typed!).map((modifier) => modifier.$type)).toContain(
    "onSubmit",
  );
  (
    modifiersOf(typed!).find((modifier) => modifier.$type === "onSubmit")
      ?.eventListener as () => void
  )();
  expect(dispatched.at(-1)).toEqual({ type: "continue" });
  // The field starts with the digits already typed.
  expect((typed?.props.text as { state: string }).state).toBe("123456789");
});

test("a whole number filled in or pasted sets the country and leaves the national number in the field, on both platforms", () => {
  const typed = reduceStage(initialStage, {
    type: "typed",
    text: "+65 8123 4567",
  });
  const page = (kind: ThemeKind) => {
    useThemeKind(kind);
    return draw(WhatsAppNumberStage, {
      state: typed,
      dispatch: noop,
      valid: e164(typed.country, typed.national) !== null,
    });
  };
  const ios = page("ios");
  expect(nodes(ios, "Picker")[0]?.props.selection).toBe("SG");
  expect(
    (nodes(ios, "SwiftTextField")[0]?.props.text as { state: string }).state,
  ).toBe("81234567");
  expect(pressable(ios, "Continue").props.accessibilityState).toEqual({
    disabled: false,
  });
  const android = page("android");
  expect(nodes(android, "CountryDropdown")[0]?.props.selected).toMatchObject({
    region: "SG",
  });
  expect(
    (nodes(android, "OutlinedTextField")[0]?.props.value as { state: string })
      .state,
  ).toBe("81234567");
});

test("the Instagram page says what signing in does, and Messenger's button waits while its sign-in is unavailable", () => {
  useThemeKind("ios-glass");
  const started: string[] = [];
  const instagram = draw(MetaIntroPage, {
    copy: copy.metaCopy("instagram"),
    available: true,
    busy: false,
    onStart: () => started.push("start"),
  });
  expect(titleOf(instagram)).toBe("Link Instagram");
  expect(said(instagram)).toContain("Only a sign-in token stays on this phone");
  // The consent: what the app asks to do with the account, as ui.md 3.11 words it.
  expect(said(instagram)).toContain(
    "telephone.computer is asking to link this account.",
  );
  expect(said(instagram)).toContain("Read your messages, on this phone");
  expect(said(instagram)).toContain("Send a message only when you tap Send");
  // No username or password field of the app's own: the page is the provider's.
  expect(nodes(instagram, "SwiftTextField")).toHaveLength(0);
  expect(nodes(instagram, "TextInput")).toHaveLength(0);
  (
    pressable(instagram, "Continue with Instagram").props.onPress as () => void
  )();
  expect(started).toEqual(["start"]);
  const messenger = draw(MetaIntroPage, {
    copy: copy.metaCopy("facebook_messenger"),
    available: false,
    busy: false,
    onStart: () => started.push("never"),
  });
  const button = pressable(messenger, "Continue with Facebook");
  expect(button.props.accessibilityState).toEqual({ disabled: true });
  expect(said(messenger)).toContain(
    "Messenger linking is temporarily unavailable.",
  );
  // Behind the gate the page is ready: with it open, Messenger's button starts the sign-in on Facebook's own page.
  const open = draw(MetaIntroPage, {
    copy: copy.metaCopy("facebook_messenger"),
    available: true,
    busy: false,
    onStart: () => started.push("messenger"),
  });
  expect(said(open)).toContain("You sign in on Facebook's own page");
  expect(said(open)).not.toContain("temporarily unavailable");
  (pressable(open, "Continue with Facebook").props.onPress as () => void)();
  expect(started.at(-1)).toBe("messenger");
  expect(
    nodes(
      draw(MetaIntroPage, {
        copy: copy.metaCopy("instagram"),
        available: true,
        busy: true,
        onStart: noop,
      }),
      "Pressable",
    ).at(-1)?.props.disabled,
  ).toBe(true);
});

test("a linked Instagram goes on to the import in the first run, or just closes when opened from Settings", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const firstRun = draw(MetaLinkedPage, {
    copy: copy.metaCopy("instagram"),
    network: "instagram",
    firstRun: true,
    onContinue: () => calls.push("continue"),
    onLinkAnother: () => calls.push("another"),
  });
  expect(titleOf(firstRun)).toBe("Instagram Linked");
  (pressable(firstRun, "Continue").props.onPress as () => void)();
  (pressable(firstRun, "Link another app").props.onPress as () => void)();
  expect(calls).toEqual(["continue", "another"]);
  const settings = draw(MetaLinkedPage, {
    copy: copy.metaCopy("instagram"),
    network: "instagram",
    firstRun: false,
    onContinue: noop,
    onLinkAnother: noop,
  });
  expect(
    nodes(settings, "Pressable").map((n) => n.props.accessibilityLabel),
  ).toEqual(["Done"]);
});

test("a sign-in that ended says why and offers a new try", () => {
  useThemeKind("ios-glass");
  const tries: string[] = [];
  const tree = draw(MetaEndedPage, {
    copy: copy.metaCopy("instagram"),
    message: "Instagram did not accept this sign-in. Try again.",
    onRetry: () => tries.push("retry"),
  });
  expect(titleOf(tree)).toBe("Sign-In Stopped");
  expect(text(tree)).toContain("did not accept this sign-in");
  (pressable(tree, "Try again").props.onPress as () => void)();
  expect(tries).toEqual(["retry"]);
});

test("every illustration draws on every platform in a frame scaled to the width, holding no text, glass, emoji, shadow or border", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const width of [320, 390, 430]) {
      env.window.width = width;
      const scale = Math.min(1.2, (width - 40) / 350);
      const drawings = [
        ...Object.entries(art).map(
          ([name, Component]) => [name, draw(Component, {})] as const,
        ),
        ["LinkedArt", draw(LinkedArt, { network: "instagram" })] as const,
      ];
      for (const [name, tree] of drawings) {
        const [root] = nodes(tree, "View");
        expect(styleOf(root!), name).toMatchObject({
          width: 350 * scale,
          height: 280 * scale,
        });
        // The picture's words are the page's, outside it, so they follow the text size.
        expect(nodes(tree, "Text"), name).toHaveLength(0);
        expect(nodes(tree, "GlassView"), name).toHaveLength(0);
        expect(decorations(tree), name).toEqual([]);
        expect(/\p{Extended_Pictographic}/u.test(text(tree)), name).toBe(false);
        // Nothing is shrunk by a transform: each piece is sized for the width it has.
        expect(
          everyNode(tree).some((node) => styleOf(node).transform !== undefined),
          name,
        ).toBe(false);
      }
    }
  }
  env.window.width = 390;
});
