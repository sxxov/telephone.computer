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
  logos,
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

// The first run's screens that only draw (UI-08): their pages, the states they
// show and what each button does. Screens with hooks are covered through the
// state machines they dispatch to (first-run, whatsapp-stages, link-apps).

const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
// The copy icon reads the clipboard through a mutation; here it records the code it was asked to copy.
const copied: string[] = [];
await mock.module(
  source("features/connections/components/copy-code.ts"),
  () => ({
    useCopyCode: (code: string) => ({
      copied: copied.includes(code),
      pending: false,
      copy: () => copied.push(code),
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

const CODE = "K7Q2-9XMB";
/** The guide window as the page sees it: not there, or up at a step. */
const NO_WINDOW = { open: false, step: 1 };
const WINDOW_AT = (step: number) => ({ open: true, step });
const waiting = (rest: Record<string, unknown> = {}) => ({
  kind: "waiting",
  code: CODE,
  remainingMs: 161_000,
  note: null,
  guide: NO_WINDOW,
  presentation: "live_activity",
  ...rest,
});

test("waiting for WhatsApp without a window: the code with its copy icon and countdown, the steps, the wait, and Continue in WhatsApp", () => {
  useThemeKind("ios-glass");
  copied.length = 0;
  const calls: string[] = [];
  const tree = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    onOpenWhatsApp: () => calls.push("open"),
    onNewCode: () => calls.push("new"),
    view: waiting(),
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
  // Nothing points to a window that is not there.
  expect(page).not.toContain("Follow the floating window");
  // Copy is an icon at the end of the code's row, not words: it copies this code and then says so.
  expect(page).not.toContain("Copy code");
  expect(symbols(tree, "copy")).toHaveLength(1);
  copied.length = 0;
  (pressable(tree, "Copy code").props.onPress as () => void)();
  expect(copied).toEqual([CODE]);
  const after = draw(WhatsAppCodeStage, { ...CODE_STAGE, view: waiting() });
  expect(symbols(after, "check")).toHaveLength(1);
  expect(symbols(after, "copy")).toHaveLength(0);
  expect(pressable(after, "Code copied")).toBeDefined();
  expect(symbols(tree, "timer")).toHaveLength(1);
  expect(
    formRows(tree).filter((row) => row.label.startsWith("Step ")),
  ).toHaveLength(4);
  (pressable(tree, "Get a new code").props.onPress as () => void)();
  (primary(tree).props.onPress as () => void)();
  expect(calls).toEqual(["new", "open"]);
  expect(primary(tree).props.accessibilityLabel).toBe("Continue in WhatsApp");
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

test("with the guide window up the page only points to it: Follow the Steps, the step it shows, the code with its copy icon, and Continue in WhatsApp", () => {
  useThemeKind("android");
  copied.length = 0;
  const calls: string[] = [];
  const tree = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    onOpenWhatsApp: () => calls.push("open"),
    view: waiting({
      remainingMs: 5_000,
      guide: WINDOW_AT(3),
      presentation: "picture_in_picture",
    }),
  });
  const page = said(tree);
  expect(titleOf(tree)).toBe("Follow the Steps");
  expect(page).toContain("A small window floats over your screen");
  expect(page).toContain("Follow the floating window");
  expect(page).toContain("Tap it for Back and Next.");
  // The pointer row leads with the picture-in-picture symbol, the window it points to.
  expect(symbols(tree, "pictureInPicture")).toHaveLength(1);
  expect(symbols(tree, "openInApp")).toHaveLength(0);
  // The window's step is on the wait's row, so the page and the window agree.
  expect(page).toContain("Step 3 of 6: Tap Linked devices");
  // The steps are the window's: the page does not list them again, nor say where the code is.
  expect(
    formRows(tree).filter((row) => row.label.startsWith("Step ")),
  ).toHaveLength(0);
  expect(page).not.toContain("Open WhatsApp and tap Settings");
  expect(page).not.toContain("floating window is closed");
  // The code is still here to copy, with its countdown and a new one.
  expect(page).toContain("Expires in 0:05");
  expect(symbols(tree, "copy")).toHaveLength(1);
  copied.length = 0;
  (pressable(tree, "Copy code").props.onPress as () => void)();
  expect(copied).toEqual([CODE]);
  expect(formRows(tree).map((row) => row.label)).toContain("Get a new code");
  // The main button is Continue in WhatsApp.
  expect(primary(tree).props.accessibilityLabel).toBe("Continue in WhatsApp");
  (primary(tree).props.onPress as () => void)();
  expect(calls).toEqual(["open"]);
  // When WhatsApp could not be opened the code stays and the page says so.
  const note = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    view: waiting({
      guide: WINDOW_AT(1),
      presentation: "picture_in_picture",
      note: "WhatsApp is not installed on this phone",
    }),
  });
  expect(said(note)).toContain("WhatsApp is not installed on this phone");
});

test("the window is up before the code: the page points to it while the code is asked for, and Continue in WhatsApp is already there", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const calls: string[] = [];
    const tree = draw(WhatsAppCodeStage, {
      ...CODE_STAGE,
      onOpenWhatsApp: () => calls.push("open"),
      view: { kind: "requesting", guide: WINDOW_AT(1) },
    });
    expect(titleOf(tree)).toBe("Follow the Steps");
    expect(said(tree)).toContain("Follow the floating window");
    expect(said(tree)).toContain("Asking WhatsApp for your code…");
    // The first steps need no code, so the person need not wait for it.
    expect(primary(tree).props.accessibilityLabel).toBe("Continue in WhatsApp");
    expect(primary(tree).props.accessibilityState).not.toEqual({
      disabled: true,
    });
    (primary(tree).props.onPress as () => void)();
    expect(calls).toEqual(["open"]);
    expect(symbols(tree, "copy")).toHaveLength(0);
  }
});

test("a window the person closed leaves the page to carry the steps, and says how to bring the window back", () => {
  useThemeKind("android");
  const tree = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    view: waiting({
      guide: { open: false, step: 4 },
      presentation: "picture_in_picture",
    }),
  });
  expect(titleOf(tree)).toBe("Enter This Code");
  expect(said(tree)).toContain(
    "The floating window is closed. Continue in WhatsApp to open it again, or follow the steps below.",
  );
  expect(
    formRows(tree).filter((row) => row.label.startsWith("Step ")),
  ).toHaveLength(4);
});

// NU-14: the wait says where the platform put the code, and when it put it nowhere it says so.
test("without a window the wait says what the platform did with the code, and never promises one it did not draw", () => {
  copied.length = 0;
  const page = (kind: ThemeKind, presentation: string | null) => {
    useThemeKind(kind);
    return said(
      draw(WhatsAppCodeStage, {
        ...CODE_STAGE,
        view: waiting({ presentation }),
      }),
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
      "Nothing can show this code while you're in WhatsApp. Copy it before you continue in WhatsApp.",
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
  // The copy icon is still there to take the code to WhatsApp.
  copied.length = 0;
  (
    pressable(
      draw(WhatsAppCodeStage, {
        ...CODE_STAGE,
        view: waiting({ presentation: "none" }),
      }),
      "Copy code",
    ).props.onPress as () => void
  )();
  expect(copied).toEqual([CODE]);
});

test("while the code is requested without a window the button waits; an expired code offers a new one; a failure says why and offers one", () => {
  useThemeKind("ios-glass");
  const requesting = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    view: { kind: "requesting", guide: NO_WINDOW },
  });
  expect(said(requesting)).toContain("Asking WhatsApp for your code…");
  expect(said(requesting)).not.toContain("Follow the floating window");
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

test("linked: the page says WhatsApp is linked, draws the WhatsApp logo in a circle, and Continue returns to the apps", () => {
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
  // The real logo (the kit's BrandLogo, round as WhatsApp draws it), not a stand-in glyph.
  expect(logos(tree)).toEqual(["whatsapp"]);
  expect(symbols(tree, "whatsapp")).toHaveLength(0);
  (pressable(tree, "Continue").props.onPress as () => void)();
  expect(calls).toEqual(["continue"]);
  // The page has no back button of its own once linked: there is nothing to undo.
  expect(nodes(tree, "Stack.Toolbar.Button")).toHaveLength(0);
});

test("the linked picture puts the app's real logo exactly in the middle of its rings, whatever the width and the app, with nothing hung off one side", () => {
  for (const [width, network] of [
    [360, "whatsapp"],
    [390, "instagram"],
    [430, "facebook_messenger"],
  ] as const) {
    env.window.width = width;
    useThemeKind("android");
    const tree = draw(LinkedArt, { network });
    expect(logos(tree)).toEqual([network]);
    // The rings are neutral: the brand's colour is only in its logo (C135).
    const tinted = nodes(tree, "View").filter(
      (node) => styleOf(node).opacity !== undefined,
    );
    expect(tinted).toHaveLength(3);
    for (const ring of tinted)
      expect(styleOf(ring).backgroundColor).toBe(env.theme.tokens.primary);
    const [frame, ...pieces] = nodes(tree, "View");
    const { width: w, height: h } = styleOf(frame!) as {
      width: number;
      height: number;
    };
    // The middle of a box placed by left and top, from the box's own size.
    const middle = (placed: r<Node>, box: r<Node>) => {
      const at = styleOf(placed) as Record<string, number>;
      const size = styleOf(box) as Record<string, number>;
      return {
        x: (at.left ?? 0) + (size.width ?? 0) / 2,
        y: (at.top ?? 0) + (size.height ?? 0) / 2,
      };
    };
    // The rings are round and share one centre: the middle of the picture.
    const rings = pieces.filter(
      (node) => styleOf(node).borderRadius !== undefined,
    );
    expect(rings).toHaveLength(3);
    for (const ring of rings) {
      expect(middle(ring, ring).x).toBeCloseTo(w / 2, 5);
      expect(middle(ring, ring).y).toBeCloseTo(h / 2, 5);
    }
    // The logo sits on that centre, as wide as it is tall, with no badge beside it.
    const wrapper = pieces.find(
      (node) =>
        styleOf(node).position === "absolute" &&
        styleOf(node).borderRadius === undefined,
    )!;
    const [, logo] = nodes(wrapper, "View");
    const { x, y } = middle(wrapper, logo!);
    expect(x).toBeCloseTo(w / 2, 5);
    expect(y).toBeCloseTo(h / 2, 5);
    expect(styleOf(logo!).width).toBe(styleOf(logo!).height);
    expect(pieces).toHaveLength(rings.length + 2);
    expect(symbols(tree, "check")).toHaveLength(0);
  }
  env.window.width = 390;
});

test("the number page collects only the number (C137): no list of stages, one joined field, and Continue asks for the code once the number is valid", () => {
  useThemeKind("ios");
  const dispatched: unknown[] = [];
  const asked: string[] = [];
  const malaysia = { region: "MY", name: "Malaysia", dial: "60" };
  const numberPage = (national: string, valid: boolean) =>
    draw(WhatsAppNumberStage, {
      state: {
        stage: "number",
        country: malaysia,
        national,
        requesting: false,
      },
      dispatch: (action: unknown) => dispatched.push(action),
      valid,
      onContinue: () => asked.push("code"),
    });
  const tree = numberPage("", false);
  const page = said(tree);
  expect(page).toContain("Enter the number you use on WhatsApp.");
  for (const gone of ["Your number", "Open WhatsApp", "Enter the code"])
    expect(page).not.toContain(gone);
  expect(formRows(tree).filter((row) => row.label.startsWith("Step "))).toEqual(
    [],
  );
  expect(page).toContain("We never message your contacts.");
  expect(primary(tree).props.accessibilityState).toEqual({ disabled: true });
  // The system's own back leaves the link: the page has no back of its own.
  expect(nodes(tree, "Stack.Screen")[0]?.props.options).toEqual({
    title: "Link WhatsApp",
  });
  // One field holds the code and the number: no separate country field.
  expect(nodes(tree, "Picker")).toHaveLength(0);
  const [input] = nodes(tree, "SwiftTextField");
  expect(input?.props.placeholder).toBe("12-345 6789");
  (input?.props.onTextChange as (value: string) => void)("12-345 6789");
  expect(dispatched).toEqual([{ type: "typed", text: "12-345 6789" }]);
  // The return key goes on only once the number is valid. The field keeps one submit modifier throughout, so it
  // stays the same SwiftUI view as the number turns valid (one added then dropped the keyboard, DR-09).
  (
    modifiersOf(input!).find((modifier) => modifier.$type === "onSubmit")
      ?.eventListener as () => void
  )();
  expect(asked).toEqual([]);
  const valid = numberPage("123456789", true);
  (primary(valid).props.onPress as () => void)();
  expect(asked).toEqual(["code"]);
  const [typed] = nodes(valid, "SwiftTextField");
  (
    modifiersOf(typed!).find((modifier) => modifier.$type === "onSubmit")
      ?.eventListener as () => void
  )();
  expect(asked).toEqual(["code", "code"]);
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
      onContinue: noop,
    });
  };
  const ios = page("ios");
  const code = formRows(ios).find((row) =>
    row.label.startsWith("Country code"),
  );
  expect(code?.label).toBe("Country code, Singapore +65");
  expect(text(code?.node)).toContain("+65");
  expect(
    (nodes(ios, "SwiftTextField")[0]?.props.text as { state: string }).state,
  ).toBe("81234567");
  expect(pressable(ios, "Continue").props.accessibilityState).toEqual({
    disabled: false,
  });
  const android = page("android");
  const leading = nodes(android, "OutlinedTextField.LeadingIcon")[0];
  expect(text(leading)).toContain("+65");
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

test("linked on Android: the large title 24 dp under the bar and the words 8 under it, inside M3's 16 dp margins, the logo 32 under them and centred (89a08cbc, 3f6b7e14)", () => {
  useThemeKind("android");
  const tree = draw(WhatsAppCodeStage, {
    ...CODE_STAGE,
    view: { kind: "linked" },
  });
  const [scroll] = nodes(tree, "ScrollView");
  const content = scroll?.props.contentContainerStyle as Record<string, number>;
  expect(content).toMatchObject({ paddingHorizontal: 16, paddingTop: 8 });
  // One margin each for the title, the words and the picture: nothing is padded twice.
  const margins = nodes(scroll, "View")
    .map((node) => styleOf(node).marginTop)
    .filter((margin) => margin !== undefined);
  expect(margins).toEqual([16, 8, 32]);
  expect(text(nodes(scroll, "Text")[0])).toBe("WhatsApp Linked");
  const frame = nodes(scroll, "View").find(
    (node) => styleOf(node).alignSelf === "center",
  );
  expect(logos(frame)).toEqual(["whatsapp"]);
});

test("Memories That Help draws the reply as the person's own bubble, in its canonical colours in both appearances (a866f79d)", () => {
  for (const kind of ["android", "android-dark", "ios-glass"] as const) {
    useThemeKind(kind);
    const { tokens } = env.theme;
    const tree = draw(art.MemoryArt!, {});
    // The reply's panel is the outgoing bubble, its two lines in the bubble's text colour.
    const reply = nodes(tree, "View").filter(
      (node) =>
        styleOf(node).backgroundColor === tokens.bubbleOut &&
        nodes(node, "View").some(
          (line) =>
            styleOf(line).backgroundColor === tokens.bubbleOutForeground,
        ),
    );
    expect(reply).toHaveLength(1);
    expect(
      nodes(reply[0], "View").filter(
        (line) => styleOf(line).backgroundColor === tokens.bubbleOutForeground,
      ),
    ).toHaveLength(2);
  }
  useThemeKind("ios-glass");
});
