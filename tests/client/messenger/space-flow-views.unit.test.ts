import { expect, test } from "bun:test";
import { chatWith, feature, rowsOf } from "./chats.support";
import {
  createElement,
  decorations,
  draw,
  everyNode,
  modifierOf,
  nodes,
  symbols,
  pressable,
  render,
  styleOf,
  text,
  touchHeight,
  env,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

// The screens of the new Space flow (UI-07, ui.md 3.9), drawn on each
// platform: what each step shows, which control goes where, and when its
// primary button waits. The views are render-only; the screens' hooks feed them.

const flow = "groups/components/flow";
const WelcomeView = await feature(`${flow}/WelcomeView.tsx`, "WelcomeView");
const ChooseChatsView = await feature(
  `${flow}/ChooseChatsView.tsx`,
  "ChooseChatsView",
);
const ChooserControls = await feature(
  `${flow}/ChooserParts.tsx`,
  "ChooserControls",
);
const ChooserItemView = await feature(
  `${flow}/ChooserItemView.tsx`,
  "ChooserItemView",
);
const ReadingFooter = await feature(
  `${flow}/ChooserParts.tsx`,
  "ReadingFooter",
);
const DetailsView = await feature(`${flow}/DetailsView.tsx`, "DetailsView");
const InviteView = await feature(`${flow}/InviteView.tsx`, "InviteView");
const SubscriptionView = await feature(
  `${flow}/SubscriptionView.tsx`,
  "SubscriptionView",
);
const PlansView = await feature(`${flow}/PlansView.tsx`, "PlansView");

import { restoreText } from "../../../packages/client/messenger/src/features/groups/plans";

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios-glass", "ios-opaque", "android"];
const call = (node: r<Node>, prop = "onPress", ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => void)(...args);

/** The primary button of a screen: the last Pressable, as BottomAction draws it last. */
function primary(tree: unknown): Node {
  const buttons = nodes(tree, "Pressable");
  return buttons[buttons.length - 1]!;
}

const progress = (tree: unknown) =>
  nodes(tree, "View").find(
    (node) => node.props.accessibilityRole === "progressbar",
  );

test("the welcome shows the Space's three benefits under one title, Close in the top bar and Continue as the bottom action", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const tree = draw(WelcomeView, {
      onClose: () => pressed.push("close"),
      onContinue: () => pressed.push("continue"),
    });
    expect(text(tree)).toContain("Create a Space");
    for (const line of [
      "Share memories with family or teammates",
      "Better reply suggestions from what your Space knows",
      "Your messages stay on your phone",
    ])
      expect(text(tree)).toContain(line);
    expect(text(tree)).not.toMatch(/workspace/iu);
    const [title] = nodes(tree, "Text").filter(
      (node) => text(node) === "Create a Space",
    );
    expect(title?.props.accessibilityRole).toBe("header");
    expect(symbols(tree, "people")).toHaveLength(1);
    expect(symbols(tree, "lock")).toHaveLength(1);
    call(pressable(tree, "Close"));
    // Close is the system glass circle on iOS, an icon button on Android: each a full touch target by itself.
    const close = pressable(tree, "Close").props.native as Node;
    if (kind.startsWith("ios"))
      expect(modifierOf(close, "buttonStyle").style).toBe("glass");
    else expect(close.type).toMatch(/IconButton$/u);
    expect(primary(tree).props.accessibilityLabel).toBe("Continue");
    call(primary(tree));
    expect(pressed).toEqual(["close", "continue"]);
    // The illustration is decoration and the screen draws nothing a shadow or border would.
    expect(decorations(tree)).toEqual([]);
    expect(nodes(tree, "ScrollView")).toHaveLength(1);
  }
});

const ROWS = rowsOf([
  chatWith(1, 50, { title: "Mum" }),
  chatWith(2, 40, { title: "Tan family" }),
  chatWith(3, 30, { title: "Badminton Sat" }),
]);

function chooseView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    picked: [],
    onRemove: (row: r<{ chatKey: string }>) =>
      calls.push(`remove ${row.chatKey}`),
    list: createElement("View", { testID: "list" }),
    canContinue: false,
    onContinue: () => calls.push("continue"),
    onBack: () => calls.push("back"),
    ...extra,
  };
  return { calls, tree: draw(ChooseChatsView, props) };
}

test("Choose Chats: a plain title, step 1 of 4, a strip of the picks, and Continue that waits for a chat", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const none = chooseView();
    expect(progress(none.tree)?.props.accessibilityLabel).toBe("Step 1 of 4");
    expect(text(none.tree)).toContain("Choose Chats");
    expect(text(none.tree)).toContain(
      "No chats selected yet. Pick at least one to continue.",
    );
    expect(nodes(none.tree, "FlashList")).toHaveLength(0);
    expect(primary(none.tree).props).toMatchObject({
      accessibilityLabel: "Continue",
      disabled: true,
    });
    expect(
      nodes(none.tree, "View").some((node) => node.props.testID === "list"),
    ).toBe(true);
    call(pressable(none.tree, "Back"));
    expect(none.calls).toEqual(["back"]);

    const some = chooseView({
      picked: [ROWS[0]!, ROWS[1]!],
      canContinue: true,
    });
    expect(text(some.tree)).not.toContain("No chats selected yet");
    const [strip] = nodes(some.tree, "FlashList");
    expect(strip?.props.horizontal).toBe(true);
    const items = strip!.props.data as readonly { chatKey: string }[];
    expect(items).toHaveLength(2);
    const first = render(
      (strip!.props.renderItem as (info: unknown) => unknown)({
        item: items[0],
      }),
    );
    expect(text(first)).toContain("Mum");
    call(
      pressable(first, `Remove ${items[0] === ROWS[0] ? "Mum" : "Tan family"}`),
    );
    expect(some.calls).toEqual([`remove ${ROWS[0]!.chatKey}`]);
    expect(primary(some.tree).props.disabled).toBe(false);
    call(primary(some.tree));
    expect(some.calls.at(-1)).toBe("continue");
  }
});

test("on iOS the title is large text in the content; on Android it is the app bar's", () => {
  useThemeKind("ios-glass");
  const ios = chooseView().tree;
  const iosTitles = nodes(ios, "Text").filter(
    (node) => text(node) === "Choose Chats",
  );
  expect(iosTitles).toHaveLength(1);
  expect(styleOf(iosTitles[0]!).fontSize).toBe(34);
  useThemeKind("android");
  const android = chooseView().tree;
  const androidTitles = nodes(android, "Text").filter(
    (node) => text(node) === "Choose Chats",
  );
  expect(androidTitles).toHaveLength(1);
  expect(styleOf(androidTitles[0]!).fontSize).toBe(22);
  // The app bar comes before the content, so a screen reader meets it first.
  const order = everyNode(android).findIndex(
    (node) => node.props.accessibilityLabel === "Back",
  );
  const list = everyNode(android).findIndex(
    (node) => node.props.testID === "list",
  );
  expect(order).toBeLessThan(list);
});

test("the search field and Select All sit above the letters, and Select All says it includes chats linked later", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const calls: string[] = [];
    const tree = draw(ChooserControls, {
      query: "tan",
      onQuery: (query: string) => calls.push(`query ${query}`),
      all: false,
      onToggleAll: () => calls.push("all"),
    });
    const [field] = nodes(tree, "TextInput");
    expect(field?.props).toMatchObject({
      accessibilityLabel: "Search chats",
      value: "tan",
    });
    call(field!, "onChangeText", "tanya");
    call(pressable(tree, "Clear search"));
    const row = pressable(
      tree,
      "Select all chats, Includes chats you link later",
    );
    expect(row.props).toMatchObject({
      accessibilityRole: "checkbox",
      accessibilityState: { disabled: false, checked: false },
    });
    call(row);
    expect(calls).toEqual(["query tanya", "query ", "all"]);
    const on = draw(ChooserControls, {
      query: "",
      onQuery: noop,
      all: true,
      onToggleAll: noop,
      disabled: true,
    });
    expect(
      pressable(on, "Select all chats, Includes chats you link later").props,
    ).toMatchObject({
      accessibilityState: { disabled: true, checked: true },
    });
  }
});

test("a letter is a header, and a chat is a round-check row of its letter's card with its source under the name", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const toggled: string[] = [];
    const props = {
      isSelected: (chatKey: string) => chatKey === ROWS[1]!.chatKey,
      disabled: false,
      onToggle: (row: r<{ chatKey: string }>) => toggled.push(row.chatKey),
    };
    const letter = draw(ChooserItemView, {
      ...props,
      item: { kind: "letter", key: "letter:T", letter: "T" },
    });
    expect(text(letter)).toBe("T");
    expect(
      nodes(letter, "Text").find((node) => text(node) === "T")?.props
        .accessibilityRole,
    ).toBe("header");
    const family = draw(ChooserItemView, {
      ...props,
      item: { kind: "row", key: "k1", row: ROWS[1]!, position: "first" },
    });
    const pressed = pressable(family, "Tan family, WhatsApp");
    expect(pressed.props.accessibilityState).toEqual({
      disabled: false,
      checked: true,
    });
    // The mark is the system checkmark on iOS, a Material checkbox symbol on Android: a long list holds no native host.
    expect(symbols(family, "check")).toHaveLength(
      kind.startsWith("ios") ? 1 : 0,
    );
    expect(symbols(family, "checkboxOn")).toHaveLength(
      kind.startsWith("ios") ? 0 : 1,
    );
    expect(nodes(family, "ComposeHost")).toHaveLength(0);
    // The source's badge sits on the avatar.
    expect(symbols(family, "whatsapp")).toHaveLength(1);
    call(pressed);
    expect(toggled).toEqual([ROWS[1]!.chatKey]);
    const mum = draw(ChooserItemView, {
      ...props,
      item: { kind: "row", key: "k2", row: ROWS[0]!, position: "last" },
    });
    expect(pressable(mum, "Mum, WhatsApp").props.accessibilityState).toEqual({
      disabled: false,
      checked: false,
    });
    // The first row of a card is rounded at its top, the last at its bottom.
    const corner = (tree: unknown, key: string) =>
      nodes(tree, "View")
        .map((node) => styleOf(node)[key])
        .find((value) => typeof value === "number" && value > 0);
    expect(corner(family, "borderTopLeftRadius")).toBeGreaterThan(0);
    expect(corner(mum, "borderBottomLeftRadius")).toBeGreaterThan(0);
    const locked = draw(ChooserItemView, {
      ...props,
      disabled: true,
      item: { kind: "row", key: "k2", row: ROWS[0]!, position: "only" },
    });
    expect(pressable(locked, "Mum, WhatsApp").props.disabled).toBe(true);
    expect(decorations(family)).toEqual([]);
  }
});

test("while the rest of the chats are read the list says so, and when a page failed it offers to try again", () => {
  useThemeKind("ios-glass");
  const retried: string[] = [];
  expect(text(draw(ReadingFooter, { reading: "done", onRetry: noop }))).toBe(
    "",
  );
  expect(text(draw(ReadingFooter, { reading: "reading", onRetry: noop }))).toBe(
    "Reading more chats…",
  );
  const failed = draw(ReadingFooter, {
    reading: "failed",
    onRetry: () => retried.push("retry"),
  });
  call(pressable(failed, "Could not read all chats. Try again"));
  expect(retried).toEqual(["retry"]);
});

function detailsView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    name: "Family",
    onName: (name: string) => calls.push(`name ${name}`),
    icon: null,
    onIcon: (icon: r<{ glyph: string; color: string }> | null) =>
      calls.push(
        icon === null ? "icon none" : `icon ${icon.glyph} ${icon.color}`,
      ),
    pendingName: null,
    canContinue: true,
    onContinue: () => calls.push("continue"),
    onBack: () => calls.push("back"),
    ...extra,
  };
  return { calls, tree: draw(DetailsView, props) };
}

test("Space Details: the icon picker, a visibly labelled name field, and the note on what is shared", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = detailsView();
    expect(progress(tree)?.props.accessibilityLabel).toBe("Step 2 of 4");
    expect(text(tree)).toContain("Space Details");
    // The label is drawn above the field, not only the placeholder.
    expect(
      nodes(tree, "Text").some((node) => text(node) === "Space name"),
    ).toBe(true);
    const [field] = nodes(tree, "TextInput");
    expect(field?.props).toMatchObject({
      accessibilityLabel: "Space name",
      value: "Family",
      maxLength: 120,
      editable: true,
    });
    expect(text(tree)).toContain(
      "Members see this name. You can change it any time.",
    );
    expect(text(tree)).toContain(
      "Memories from the chats you add are shared with the members you invite. Raw messages never leave your phone.",
    );
    call(field!, "onChangeText", "Fam");
    call(pressable(tree, "Choose Space icon"));
    call(pressable(tree, "Add icon"));
    // Choosing starts from the first glyph on the first colour.
    expect(calls).toEqual(["name Fam", "icon space blue", "icon space blue"]);
    expect(symbols(tree, "camera")).toHaveLength(1);
    call(primary(tree));
    expect(calls.at(-1)).toBe("continue");
  }
});

test("Continue waits for a name, and an unconfirmed creation fixes the name it will send again", () => {
  useThemeKind("ios-glass");
  const blank = detailsView({ name: "", canContinue: false });
  expect(primary(blank.tree).props.disabled).toBe(true);
  const waiting = detailsView({ pendingName: "Family" });
  expect(nodes(waiting.tree, "TextInput")[0]?.props.editable).toBe(false);
  expect(text(waiting.tree)).toContain("Creating “Family” was not confirmed");
  expect(text(waiting.tree)).toContain("only one Space is made");
  expect(text(waiting.tree)).not.toContain("You can change it any time");
  const withIcon = detailsView({ icon: { glyph: "heart", color: "teal" } });
  expect(text(withIcon.tree)).toContain("Remove icon");
  expect(symbols(withIcon.tree, "camera")).toHaveLength(0);
});

test("a chosen Space icon is changed by colour and glyph, or taken away", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = detailsView({
    icon: { glyph: "heart", color: "teal" },
  });
  expect(pressable(tree, "Teal colour").props.accessibilityState).toEqual({
    checked: true,
  });
  expect(pressable(tree, "Heart icon").props.accessibilityState).toEqual({
    checked: true,
  });
  call(pressable(tree, "Orange colour"));
  call(pressable(tree, "Briefcase icon"));
  call(pressable(tree, "Remove icon"));
  expect(calls).toEqual(["icon heart orange", "icon work teal", "icon none"]);
});

const CONTACTS = [
  { chatKey: "mum", name: "Mum", source: "From WhatsApp", network: "whatsapp" },
  {
    chatKey: "pn",
    name: "Priya Nair",
    source: "From Instagram",
    network: "instagram",
  },
];

function inviteView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    linkChosen: false,
    onLink: () => calls.push("link"),
    email: "",
    onEmail: (email: string) => calls.push(`email ${email}`),
    onAddEmail: () => calls.push("add"),
    emailError: undefined,
    emails: [],
    onRemoveEmail: (email: string) => calls.push(`remove ${email}`),
    contacts: CONTACTS,
    invited: new Set<string>(),
    onToggleContact: (contact: r<{ chatKey: string }>) =>
      calls.push(`invite ${contact.chatKey}`),
    invitedCount: 0,
    noteOpen: false,
    onToggleNote: () => calls.push("note"),
    onSkip: () => calls.push("skip"),
    onContinue: () => calls.push("continue"),
    onBack: () => calls.push("back"),
    ...extra,
  };
  return { calls, tree: draw(InviteView, props) };
}

test("Invite Members: Skip in the top bar, the link, an address and suggested people, with Continue below", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = inviteView();
    expect(progress(tree)?.props.accessibilityLabel).toBe("Step 3 of 4");
    expect(text(tree)).toContain("Invite Members");
    call(pressable(tree, "Skip"));
    // Skip is a text button: its label's frame is the 44 pt touch area on iOS, Material's text button the 48 dp one.
    const skip = pressable(tree, "Skip").props.native as Node;
    if (kind.startsWith("ios"))
      expect(
        modifierOf(nodes(skip.props.children, "SwiftText")[0]!, "frame"),
      ).toMatchObject({ minHeight: 44 });
    else expect(skip.type).toBe("TextButton");
    // The link row, its caption and the address field.
    expect(text(tree)).toContain("Share invite link");
    expect(text(tree)).toContain("Anyone with the link can ask to join");
    call(
      pressable(
        tree,
        "Share invite link, Anyone with the link can ask to join",
      ),
    );
    const email = nodes(tree, "TextInput").find(
      (node) => node.props.accessibilityLabel === "Invite by email",
    )!;
    expect(email.props).toMatchObject({
      placeholder: "name@example.com",
      keyboardType: "email-address",
      returnKeyType: "send",
    });
    call(email, "onChangeText", "mei@example.com");
    call(email, "onSubmitEditing");
    // The suggestions' header, caption and people.
    expect(text(tree)).toContain("Suggested from your chats");
    expect(text(tree)).toContain(
      "People you have chatted with recently on your linked chat apps. Don't see your contact?",
    );
    expect(text(tree)).toContain("No one invited");
    expect(text(tree)).toContain("From WhatsApp");
    expect(text(tree)).toContain("From Instagram");
    call(pressable(tree, "Invite Mum"));
    expect(calls).toEqual([
      "skip",
      "link",
      "email mei@example.com",
      "add",
      "invite mum",
    ]);
    expect(primary(tree).props.accessibilityLabel).toBe("Continue");
    // Continue is never disabled: inviting is optional.
    expect(primary(tree).props.disabled).toBe(false);
    call(primary(tree));
    expect(calls.at(-1)).toBe("continue");
  }
});

test("the invite link says it will be ready once the Space is made, invited people say Invited, and the count follows", () => {
  useThemeKind("ios-glass");
  const { tree } = inviteView({
    linkChosen: true,
    invited: new Set(["mum"]),
    invitedCount: 2,
    emails: ["mei@example.com"],
  });
  // No link exists before the Space does: the row says so, never "Link copied".
  expect(text(tree)).toContain("Ready to share once your Space is made");
  expect(text(tree)).not.toContain("Link copied");
  expect(text(tree)).not.toContain("Anyone with the link can ask to join");
  expect(symbols(tree, "check")).toHaveLength(1);
  // Someone marked to invite gets the link, and the list says so.
  expect(text(tree)).toContain(
    "People you invite get the invite link, ready to share once your Space is made.",
  );
  expect(text(inviteView().tree).includes("get the invite link")).toBe(false);
  expect(text(tree)).toContain("2 invited");
  expect(pressable(tree, "Invited Mum. Tap to undo")).toBeDefined();
  expect(pressable(tree, "Invite Priya Nair")).toBeDefined();
  const removed: string[] = [];
  const withEmail = inviteView({
    emails: ["mei@example.com"],
    onRemoveEmail: (email: string) => removed.push(email),
  });
  expect(text(withEmail.tree)).toContain("mei@example.com");
  call(pressable(withEmail.tree, "Remove mei@example.com"));
  expect(removed).toEqual(["mei@example.com"]);
  const wrong = inviteView({ emailError: "Enter a valid email address." });
  expect(text(wrong.tree)).toContain("Enter a valid email address.");
});

test("the info button opens a note about who is suggested, and closes it again", () => {
  useThemeKind("ios-glass");
  const closed = inviteView();
  const note =
    "Only people you've messaged on WhatsApp, Instagram or Messenger appear here. You can also invite anyone by email or with the invite link.";
  expect(text(closed.tree)).not.toContain(note);
  const button = pressable(closed.tree, "Why don't I see my contact?");
  expect(button.props.accessibilityState).toEqual({ expanded: false });
  expect(touchHeight(button)).toBeGreaterThanOrEqual(44);
  call(button);
  expect(closed.calls).toEqual(["note"]);
  const open = inviteView({ noteOpen: true });
  expect(text(open.tree)).toContain(note);
  expect(
    pressable(open.tree, "Why don't I see my contact?").props
      .accessibilityState,
  ).toEqual({ expanded: true });
  // With no one to suggest the list is just the note and the other two ways in.
  const none = inviteView({ contacts: [] });
  expect(text(none.tree)).not.toContain("From WhatsApp");
});

function subscriptionView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    name: "Family",
    chats: "3 chats",
    onBack: () => calls.push("back"),
    onPlans: () => calls.push("plans"),
    onSubscribe: () => calls.push("subscribe"),
    subscribing: false,
    canSubscribe: true,
    status: "",
    onRestore: () => calls.push("restore"),
    note: "",
    ...extra,
  };
  return { calls, tree: draw(SubscriptionView, props) };
}

test("Your Space: the Space's header, a plan card of placeholders, See all plans and Not now both going to All Plans, and Subscribe", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = subscriptionView();
    expect(progress(tree)?.props.accessibilityLabel).toBe("Step 4 of 4");
    expect(text(tree)).toContain("Family");
    expect(text(tree)).toContain("Your new Space · 3 chats");
    expect(text(tree)).toContain("[PRICE]");
    expect(text(tree)).toContain("/ month");
    for (const feature of [
      "Shared memories across members",
      "Reply suggestions from shared memories",
      "Up to [N] members",
      "30-day recovery if you cancel",
    ])
      expect(text(tree)).toContain(feature);
    expect(symbols(tree, "check")).toHaveLength(4);
    expect(text(tree)).toContain(
      "through the " +
        (kind === "android" ? "Google Play" : "App Store") +
        ". Cancel anytime.",
    );
    call(pressable(tree, "Not now"));
    call(pressable(tree, "See all plans"));
    call(pressable(tree, "Restore purchase"));
    expect(calls).toEqual(["plans", "plans", "restore"]);
    expect(primary(tree).props).toMatchObject({
      accessibilityLabel: "Subscribe",
      disabled: false,
    });
    call(primary(tree));
    expect(calls.at(-1)).toBe("subscribe");
    // Restore purchase is a plain text button next to Subscribe, not a card.
    expect(pressable(tree, "Restore purchase").props.accessibilityRole).toBe(
      "button",
    );
    expect(decorations(tree)).toEqual([]);
  }
});

test("Subscribe waits while it runs or when something is missing, and the note under it says what a restore found or what the person waits on", () => {
  useThemeKind("ios-glass");
  const busy = subscriptionView({ subscribing: true });
  expect(primary(busy.tree).props).toMatchObject({
    accessibilityLabel: "Subscribing…",
    disabled: true,
  });
  const missing = subscriptionView({
    canSubscribe: false,
    status: "Sign in to use Spaces.",
  });
  expect(primary(missing.tree).props.disabled).toBe(true);
  expect(text(missing.tree)).toContain("Sign in to use Spaces.");
  const restored = subscriptionView({ note: restoreText("ios") });
  expect(text(restored.tree)).toContain(
    "No earlier purchase found for this Apple Account.",
  );
  useThemeKind("android");
  expect(
    text(subscriptionView({ note: restoreText("android") }).tree),
  ).toContain("Google Account");
  // A note is neutral, not an error; an error shows in the error colour.
  const waiting = subscriptionView({ note: "Your purchase is waiting." });
  expect(text(waiting.tree)).toContain("Your purchase is waiting.");
});

function plansView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    period: "monthly",
    onPeriod: (period: string) => calls.push(`period ${period}`),
    plan: "space",
    onPlan: (plan: string) => calls.push(`plan ${plan}`),
    onBack: () => calls.push("back"),
    onContinue: () => calls.push("continue"),
    subscribing: false,
    canContinue: true,
    status: "",
    onRestore: () => calls.push("restore"),
    note: "",
    legal: null,
    onLegal: (page: string) => calls.push(`legal ${page}`),
    ...extra,
  };
  return { calls, tree: draw(PlansView, props) };
}

test("All Plans: monthly or yearly, two plans one of them chosen, Restore purchase by the button, and the legal links last", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = plansView();
    expect(text(tree)).toContain("All Plans");
    // The period, the two plan cards (read by their own text), the legal links
    // at the end of the content, then the bottom action.
    const labels = nodes(tree, "Pressable")
      .map((node) => node.props.accessibilityLabel)
      .filter((label) => label !== "Back");
    expect(labels).toEqual([
      "Monthly",
      "Yearly · Save [X]%",
      undefined,
      undefined,
      "Terms of Service",
      "Privacy Policy",
      "Restore purchase",
      "Continue with Space",
    ]);
    expect(
      nodes(tree, "Pressable").filter(
        (node) => node.props.accessibilityRole === "radio",
      ),
    ).toHaveLength(4);
    expect(text(tree)).toContain("Space Plus");
    expect(text(tree)).toContain("Refine any suggestion with a prompt");
    expect(text(tree)).toContain("Billed monthly, cancel anytime");
    expect(text(tree)).not.toContain("Save [X]% ");
    call(pressable(tree, "Yearly · Save [X]%"));
    call(pressable(tree, "Terms of Service"));
    call(pressable(tree, "Privacy Policy"));
    call(pressable(tree, "Restore purchase"));
    expect(calls).toEqual([
      "period yearly",
      "legal terms",
      "legal privacy",
      "restore",
    ]);
    // The legal links are the very last of the scrolling content, below the cards.
    const content = text(tree);
    expect(content.indexOf("Terms of Service")).toBeGreaterThan(
      content.indexOf("Refine any suggestion with a prompt"),
    );
    expect(primary(tree).props.accessibilityLabel).toBe("Continue with Space");
    expect(decorations(tree)).toEqual([]);
  }
});

test("choosing the yearly period or Space Plus changes the prices' words, the badge and the button", () => {
  useThemeKind("ios-glass");
  const yearly = plansView({ period: "yearly", plan: "plus" });
  expect(text(yearly.tree)).toContain("/ year");
  expect(text(yearly.tree)).toContain("Billed once a year");
  expect(
    nodes(yearly.tree, "Text").filter((node) => text(node) === "Save [X]%"),
  ).toHaveLength(2);
  expect(primary(yearly.tree).props.accessibilityLabel).toBe(
    "Continue with Space Plus",
  );
  // Only the chosen card has a ring.
  const rings = nodes(yearly.tree, "View").filter(
    (node) =>
      styleOf(node).backgroundColor === env.theme.colors.tint &&
      styleOf(node).padding === 3,
  );
  expect(rings).toHaveLength(1);
  const picked: string[] = [];
  const choose = plansView({ onPlan: (plan: string) => picked.push(plan) });
  const radios = nodes(choose.tree, "Pressable").filter(
    (node) =>
      node.props.accessibilityRole === "radio" &&
      node.props.accessibilityLabel === undefined,
  );
  expect(radios).toHaveLength(2);
  call(radios[1]!);
  expect(picked).toEqual(["plus"]);
});

test("Continue waits while creating or without an account, a restore says so, and a legal link says its page is not published yet", () => {
  useThemeKind("ios-glass");
  const busy = plansView({ subscribing: true });
  expect(primary(busy.tree).props).toMatchObject({
    accessibilityLabel: "Subscribing…",
    disabled: true,
  });
  expect(primary(plansView({ canContinue: false }).tree).props.disabled).toBe(
    true,
  );
  expect(text(plansView({ note: restoreText("ios") }).tree)).toContain(
    "No earlier purchase found for this Apple Account.",
  );
  expect(text(plansView({ status: "Sign in to use Spaces." }).tree)).toContain(
    "Sign in to use Spaces.",
  );
  expect(text(plansView({ legal: "terms" }).tree)).toContain(
    "The Terms of Service will be available at launch.",
  );
  expect(text(plansView({ legal: "privacy" }).tree)).toContain(
    "The Privacy Policy will be available at launch.",
  );
});
