import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  decorations,
  draw,
  env,
  loadSource,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

// The first run's screens that only draw (UI-08): their pages, the states they
// show and what each button does. Screens with hooks are covered through the
// state machines they dispatch to (first-run, whatsapp-stages, link-apps).

const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
// The copy button reads the clipboard through a mutation; it renders as its own host element here.
await mock.module(
  source("features/connections/components/CopyCodeButton.tsx"),
  () => ({
    CopyCodeButton: "CopyCodeButton",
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
const CountrySheet = await loadSource(
  "features/connections/components/CountrySheet.tsx",
  "CountrySheet",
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
const MetaStepForm = await loadSource(
  "features/connections/components/MetaStepForm.tsx",
  "MetaStepForm",
);
const ImportRowView = await loadSource(
  "features/sync/components/ImportRowView.tsx",
  "ImportRowView",
);
const NotificationCards = await loadSource(
  "features/auth/components/NotificationCards.tsx",
  "NotificationCards",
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

/** The page's primary button, the last pressable on it. */
function primary(tree: unknown): Node {
  const all = nodes(tree, "Pressable");
  return all[all.length - 1]!;
}

test("the code is two groups of four tiles in a fixed-width face, spoken as one code", () => {
  useThemeKind("ios-glass");
  const tree = draw(PairingCode, { code: "K7Q2-9XMB" });
  const [outer] = nodes(tree, "View");
  expect(outer?.props).toMatchObject({
    accessible: true,
    accessibilityLabel: "Link code K7Q2-9XMB",
  });
  const characters = nodes(tree, "Text");
  expect(characters.map((node) => text(node)).join("")).toBe("K7Q29XMB");
  for (const character of characters)
    expect(styleOf(character)).toMatchObject({
      fontFamily: "Menlo",
      fontSize: 34,
      fontWeight: "600",
    });
  const tiles = nodes(tree, "View").filter(
    (node) => styleOf(node).width === 34 && styleOf(node).height === 56,
  );
  expect(tiles).toHaveLength(8);
  expect(styleOf(tiles[0]!).backgroundColor).toBe(env.theme.colors.fill);
  expect(decorations(tree)).toEqual([]);
});

const CODE_STAGE = {
  onBack: noop,
  onOpenWhatsApp: noop,
  onNewCode: noop,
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
  const page = text(tree);
  expect(page).toContain("Enter This Code");
  expect(page).toContain("Expires in 2:41");
  expect(page).toContain("Waiting for WhatsApp…");
  expect(page).toContain("We move on as soon as the link goes through.");
  expect(page).toContain("Tap Link with phone number instead");
  expect(page).toContain(
    "A Live Activity shows this code on your Lock Screen, and in the Dynamic Island on iPhones that have one.",
  );
  expect(nodes(tree, "CopyCodeButton")[0]?.props.code).toBe("K7Q2-9XMB");
  expect(nodes(tree, "Lucide:Timer")).toHaveLength(1);
  expect(
    nodes(tree, "View").filter((node) =>
      String(node.props.accessibilityLabel).startsWith("Step "),
    ),
  ).toHaveLength(4);
  (pressable(tree, "Get a new code").props.onPress as () => void)();
  (primary(tree).props.onPress as () => void)();
  expect(calls).toEqual(["new", "open"]);
  expect(primary(tree).props.accessibilityLabel).toBe("Open WhatsApp");
  expect(
    nodes(tree, "Pressable").find((n) => n.props.accessibilityLabel === "Back"),
  ).toBeDefined();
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
  expect(text(tree)).toContain("WhatsApp is not installed on this phone");
  // The window opens only through the in-app Open WhatsApp button, and the copy says so.
  expect(text(tree)).toContain(
    "Open WhatsApp from here and a small floating window keeps this code in view.",
  );
  expect(text(tree)).toContain("Expires in 0:05");
  expect(text(tree)).not.toContain("Dynamic Island");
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
    return text(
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
  expect(
    nodes(
      draw(WhatsAppCodeStage, { ...CODE_STAGE, view: waiting("none") }),
      "CopyCodeButton",
    )[0]?.props.code,
  ).toBe("K7Q2-9XMB");
});

test("while the code is requested the button waits; an expired code offers a new one; a failure says why and offers one", () => {
  useThemeKind("ios-glass");
  const requesting = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    view: { kind: "requesting" },
  });
  expect(text(requesting)).toContain("Asking WhatsApp for your code…");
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
  expect(text(expired)).toContain("This code has expired");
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
  expect(text(failed)).toContain("WhatsApp could not link");
  expect(text(failed)).toContain("too many attempts");
  expect(nodes(failed, "CopyCodeButton")).toHaveLength(0);
});

test("linked: the page says WhatsApp is linked, draws its picture, and Continue returns to the apps", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    onContinue: () => calls.push("continue"),
    view: { kind: "linked" },
  });
  expect(text(tree)).toContain("WhatsApp Linked");
  expect(text(tree)).toContain(
    "Your WhatsApp chats will start showing up in a moment.",
  );
  expect(nodes(tree, "Lucide:Check").length).toBeGreaterThan(0);
  (pressable(tree, "Continue").props.onPress as () => void)();
  expect(calls).toEqual(["continue"]);
  // The page has no back button once linked: there is nothing to undo.
  expect(
    nodes(tree, "Pressable").some((n) => n.props.accessibilityLabel === "Back"),
  ).toBe(false);
});

test("Before You Switch lists the six steps with the right Settings step for the phone, and Get my code asks for the code", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(WhatsAppBeforeStage, {
    onBack: noop,
    onGetCode: () => calls.push("code"),
  });
  const page = text(tree);
  expect(page).toContain("Before You Switch");
  const steps = nodes(tree, "View").filter((node) =>
    String(node.props.accessibilityLabel).startsWith("Step "),
  );
  expect(
    steps.map((step) => String(step.props.accessibilityLabel).slice(0, 6)),
  ).toEqual(["Step 1", "Step 2", "Step 3", "Step 4", "Step 5", "Step 6"]);
  expect(page).toContain("It is at the bottom right.");
  expect(page).toContain("in your Dynamic Island");
  expect(page).toContain("Face ID or your passcode");
  (pressable(tree, "Get my code").props.onPress as () => void)();
  expect(calls).toEqual(["code"]);
  useThemeKind("android");
  const android = text(
    draw(WhatsAppBeforeStage, { onBack: noop, onGetCode: noop }),
  );
  expect(android).toContain("It is in the three-dot menu at the top right.");
  expect(android).toContain("in a small floating window");
});

test("the number page lists the three stages, shows the country and the number, and Continue waits for a valid number", () => {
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
    onBack: noop,
    onPickCountry: () => dispatched.push("pick"),
  });
  const page = text(tree);
  expect(page).toContain("Link WhatsApp");
  for (const stage of ["Your number", "Open WhatsApp", "Enter the code"])
    expect(page).toContain(stage);
  expect(page).toContain("Malaysia +60");
  expect(page).toContain("We never message your contacts.");
  expect(primary(tree).props.accessibilityState).toEqual({ disabled: true });
  const country = pressable(tree, "Country code, Malaysia plus 60, change");
  (country.props.onPress as () => void)();
  const [input] = nodes(tree, "TextInput");
  (input?.props.onChangeText as (value: string) => void)("12-345 6789");
  expect(dispatched).toEqual(["pick", { type: "typed", text: "12-345 6789" }]);
  expect(input?.props.onSubmitEditing).toBeUndefined();
  const valid = draw(WhatsAppNumberStage, {
    state: {
      stage: "number",
      country: malaysia,
      national: "123456789",
      requesting: false,
    },
    dispatch: (action: unknown) => dispatched.push(action),
    valid: true,
    onBack: noop,
    onPickCountry: noop,
  });
  (primary(valid).props.onPress as () => void)();
  expect(dispatched.at(-1)).toEqual({ type: "continue" });
  expect(nodes(valid, "TextInput")[0]?.props.value).toBe("123456789");
});

test("the country sheet lists the codes with the chosen one checked, and choosing one reports it", () => {
  useThemeKind("ios-glass");
  const chosen: unknown[] = [];
  const malaysia = { region: "MY", name: "Malaysia", dial: "60" };
  const tree = draw(CountrySheet, {
    visible: true,
    selected: malaysia,
    onSelect: (country: unknown) => chosen.push(country),
    onClose: noop,
  });
  expect(text(tree)).toContain("Singapore");
  expect(text(tree)).toContain("+65");
  expect(nodes(tree, "Lucide:Check")).toHaveLength(1);
  const singapore = nodes(tree, "Pressable").find((node) =>
    String(node.props.accessibilityLabel).startsWith("Singapore"),
  );
  (singapore?.props.onPress as () => void)();
  expect(chosen).toEqual([{ region: "SG", name: "Singapore", dial: "65" }]);
  expect(
    nodes(
      draw(CountrySheet, {
        visible: false,
        selected: malaysia,
        onSelect: noop,
        onClose: noop,
      }),
      "View",
    ),
  ).toHaveLength(0);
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
  expect(text(instagram)).toContain("Link Instagram");
  expect(text(instagram)).toContain(
    "Only a sign-in token stays on this phone.",
  );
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
  expect(text(messenger)).toContain(
    "Messenger linking is temporarily unavailable.",
  );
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
  expect(text(firstRun)).toContain("Instagram Linked");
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
    message:
      "Instagram did not accept this sign-in. Check what you typed and try again.",
    onRetry: () => tries.push("retry"),
  });
  expect(text(tree)).toContain("Sign-In Stopped");
  expect(text(tree)).toContain("did not accept this sign-in");
  (pressable(tree, "Try again").props.onPress as () => void)();
  expect(tries).toEqual(["retry"]);
});

const step = {
  status: "input_required",
  stepToken: "step-a",
  instructions: "Sign in",
  canGoBack: false,
  fields: [
    { id: "user", type: "identifier", label: "Username, email or phone" },
    { id: "pass", type: "password", label: "Password" },
    { id: "code", type: "verification_code", label: "Security code" },
    {
      id: "choice",
      type: "select",
      label: "Where should we send the code?",
      options: [
        { id: "sms", label: "Text message" },
        { id: "email", label: "Email" },
      ],
    },
  ],
};

test("a sign-in step draws the fields the source asks for, with the right keyboard each, and a choice as rows with the picked one checked", () => {
  useThemeKind("ios-glass");
  const changes: [string, string][] = [];
  const tree = draw(MetaStepForm, {
    step,
    values: { user: "aisha.r", choice: "email" },
    onChange: (id: string, value: string) => changes.push([id, value]),
    onSubmit: noop,
    error: "Complete every field before continuing",
  });
  const inputs = nodes(tree, "TextInput");
  expect(inputs.map((input) => input.props.accessibilityLabel)).toEqual([
    "Username, email or phone",
    "Password",
    "Security code",
  ]);
  expect(inputs.map((input) => Boolean(input.props.secureTextEntry))).toEqual([
    false,
    true,
    false,
  ]);
  expect(inputs[2]?.props.autoComplete).toBe("one-time-code");
  expect(inputs[0]?.props.value).toBe("aisha.r");
  (inputs[1]?.props.onChangeText as (value: string) => void)("hunter2");
  const email = nodes(tree, "Pressable").find((node) =>
    String(node.props.accessibilityLabel).startsWith("Email"),
  );
  (email?.props.onPress as () => void)();
  expect(changes).toEqual([
    ["pass", "hunter2"],
    ["choice", "email"],
  ]);
  expect(nodes(tree, "Lucide:Check")).toHaveLength(1);
  expect(text(tree)).toContain("Where should we send the code?");
  expect(text(tree)).toContain("Complete every field before continuing");
  expect(styleOf(nodes(tree, "Text").at(-1)!).color).toBe(
    env.theme.colors.error,
  );
});

test("an import row shows its network, how far it is and the counts, and a finished one shows a check instead of a share", () => {
  useThemeKind("ios-glass");
  const working = draw(ImportRowView, {
    row: {
      network: "whatsapp",
      name: "WhatsApp",
      state: "importing",
      discovered: 128,
      handled: 94,
      processed: 94,
      fraction: 94 / 128,
      right: "73%",
      status: "Found 128 · imported 94",
    },
  });
  expect(text(working)).toContain("WhatsApp");
  expect(text(working)).toContain("73%");
  expect(text(working)).toContain("Found 128 · imported 94");
  const [bar] = nodes(working, "View").filter(
    (node) => node.props.accessibilityRole === "progressbar",
  );
  expect(bar?.props.accessibilityLabel).toBe("WhatsApp import progress");
  expect(bar?.props.accessibilityValue).toMatchObject({ now: 73 });
  expect(nodes(working, "Lucide:Check")).toHaveLength(0);
  const done = draw(ImportRowView, {
    row: {
      network: "instagram",
      name: "Instagram",
      state: "done",
      discovered: 36,
      handled: 36,
      processed: 36,
      fraction: 1,
      right: "100%",
      status: "Found 36 · imported 36",
    },
  });
  expect(nodes(done, "Lucide:Check")).toHaveLength(1);
  expect(text(done)).not.toContain("100%");
});

test("the example notifications are decoration with made-up senders, and the last is the one the app is for", () => {
  useThemeKind("ios-glass");
  const tree = draw(NotificationCards, {});
  expect(nodes(tree, "View")[0]?.props).toMatchObject({
    accessibilityElementsHidden: true,
    importantForAccessibility: "no-hide-descendants",
  });
  expect(text(tree)).toContain("Needs a reply");
  expect(text(tree)).toContain("3 suggested replies are ready.");
  expect(nodes(tree, "Lucide:Sparkle")).toHaveLength(1);
  expect(nodes(tree, "Lucide:Bell")).toHaveLength(2);
});

test("every illustration draws on every platform in its 350 by 280 box, with no emoji, shadow or border", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const drawings = [
      ...Object.entries(art).map(
        ([name, Component]) => [name, draw(Component, {})] as const,
      ),
      ["LinkedArt", draw(LinkedArt, { network: "instagram" })] as const,
    ];
    for (const [name, tree] of drawings) {
      const [root] = nodes(tree, "View");
      expect(styleOf(root!), name).toMatchObject({ width: 350, height: 280 });
      expect(decorations(tree), name).toEqual([]);
      expect(/\p{Extended_Pictographic}/u.test(text(tree)), name).toBe(false);
    }
  }
  env.window.width = 390;
});
