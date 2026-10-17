import { expect, test } from "bun:test";
import "./ui.support";
import {
  barButton,
  call,
  formRows,
  pressRow,
  primary,
  progress,
  rowOf,
  said,
  waitFor,
} from "./space-native.support";
import { feature } from "./chats.support";
import {
  decorations,
  draw,
  env,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { restoreText } from "../../../packages/client/messenger/src/features/groups/plans";

// The form steps and the plan steps of the new Space flow (ui.md 3.9, C132): Space
// Details and Invite Members as native forms, then Your Space and All Plans. The
// views are render-only; the screens' hooks feed them.

const flow = "groups/components/flow";
const DetailsView = await feature(`${flow}/DetailsView.tsx`, "DetailsView");
const InviteView = await feature(`${flow}/InviteView.tsx`, "InviteView");
const SubscriptionView = await feature(
  `${flow}/SubscriptionView.tsx`,
  "SubscriptionView",
);
const PlansView = await feature(`${flow}/PlansView.tsx`, "PlansView");

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];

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
    ...extra,
  };
  return { calls, tree: draw(DetailsView, props) };
}

test("Space Details: step 2 of 4 in a native form with the icon picker, a labelled name field, and the note on what is shared", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = detailsView();
    // Step 2 of 4 is the form's first row, a native progress row.
    const label = "Step 2 of 4, 50 percent";
    expect(
      [...nodes(tree, "VStack"), ...nodes(tree, "ListItem")].some(
        (node) =>
          formRows(node).some((row) => row.label === label) ||
          JSON.stringify(node.props.modifiers ?? []).includes(label),
      ),
    ).toBe(true);
    expect(
      nodes(tree, "ProgressView").length + nodes(tree, "LinearProgress").length,
    ).toBe(1);
    expect(text(tree)).not.toContain("Space Details");
    // Back is the native stack's: the step draws no bar buttons of its own.
    expect(nodes(tree, "Stack.Toolbar")).toHaveLength(0);
    // The name field: labelled, with the helper under it.
    const [field] = nodes(tree, "TextInput");
    expect(field?.props).toMatchObject({
      defaultValue: "Family",
      placeholder: "e.g. Family",
      maxLength: 120,
      editable: true,
    });
    expect(said(tree)).toContain("Space name");
    expect(said(tree)).toContain(
      "Members see this name. You can change it any time.",
    );
    expect(said(tree)).toContain(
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
    expect(decorations(tree)).toEqual([]);
  }
});

test("Continue waits for a name, and an unconfirmed creation fixes the name it will send again", () => {
  useThemeKind("ios");
  const blank = detailsView({ name: "", canContinue: false });
  expect(primary(blank.tree).props.disabled).toBe(true);
  const waiting = detailsView({ pendingName: "Family" });
  expect(nodes(waiting.tree, "TextInput")[0]?.props.editable).toBe(false);
  expect(said(waiting.tree)).toContain("Creating “Family” was not confirmed");
  expect(said(waiting.tree)).toContain("only one Space is made");
  expect(said(waiting.tree)).not.toContain("You can change it any time");
  // The field starts again from the name the creation will send.
  expect(nodes(waiting.tree, "TextInput")[0]?.props.defaultValue).toBe(
    "Family",
  );
  const withIcon = detailsView({ icon: { glyph: "heart", color: "teal" } });
  expect(text(withIcon.tree)).toContain("Remove icon");
  expect(symbols(withIcon.tree, "camera")).toHaveLength(0);
});

test("a chosen Space icon is changed by colour and glyph, or taken away", () => {
  useThemeKind("ios");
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
    emails: [],
    emailError: undefined,
    emailResetKey: 0,
    onAddEmail: (typed: string) => calls.push(`add ${typed}`),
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
    ...extra,
  };
  return { calls, tree: draw(InviteView, props) };
}

test("Invite Members: Skip in the bar, the link, an address and suggested people in a native form, with Continue below", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = inviteView();
    expect(said(tree)).not.toContain("Invite Members");
    call(barButton(tree, "Skip"));
    // Skip is a text button at the end of the bar, and nothing at the start: back is the system's.
    expect(
      nodes(tree, "Stack.Toolbar").map((node) => node.props.placement),
    ).toEqual(["right"]);
    // The link row, its caption and the address field.
    expect(said(tree)).toContain("Share invite link");
    expect(said(tree)).toContain("Anyone with the link can ask to join");
    pressRow(tree, "Share invite link, Anyone with the link can ask to join");
    const [email] = nodes(tree, "TextInput");
    expect(email?.props).toMatchObject({
      placeholder: "name@example.com",
      keyboardType: "email-address",
      returnKeyType: "send",
      autoCapitalize: "none",
    });
    call(email!, "onSubmitEditing", "mei@example.com");
    // The suggestions' header, caption and people.
    expect(said(tree)).toContain("Suggested from your chats");
    expect(said(tree)).toContain(
      "People you have chatted with recently on your linked chat apps.",
    );
    expect(said(tree)).toContain("No one invited");
    expect(said(tree)).toContain("From WhatsApp");
    expect(said(tree)).toContain("From Instagram");
    pressRow(tree, "Invite Mum");
    expect(calls).toEqual([
      "skip",
      "link",
      "add mei@example.com",
      "invite mum",
    ]);
    expect(primary(tree).props.accessibilityLabel).toBe("Continue");
    // Continue is never disabled: inviting is optional.
    expect(primary(tree).props.disabled).toBe(false);
    call(primary(tree));
    expect(calls.at(-1)).toBe("continue");
  }
});

test("the link row is picked once chosen and says it will be ready once the Space is made, invited people are marked, and an address can be taken back", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const ios = kind === "ios";
    const { tree, calls } = inviteView({
      linkChosen: true,
      invited: new Set(["mum"]),
      invitedCount: 2,
      emails: ["mei@example.com"],
    });
    // No link exists before the Space does: the row says so, never "Link copied".
    expect(said(tree)).toContain("Ready to share once your Space is made");
    expect(said(tree)).not.toContain("Link copied");
    expect(said(tree)).not.toContain("Anyone with the link can ask to join");
    // Marked rows show the check on iOS and a ticked checkbox on Android: the link and Mum.
    const marks = ios
      ? nodes(tree, "SwiftImage").filter(
          (node) => node.props.systemName === ICONS.check.ios,
        )
      : nodes(tree, "Checkbox").filter((node) => node.props.value === true);
    expect(marks).toHaveLength(2);
    // Someone marked to invite gets the link, and the list says so.
    expect(said(tree)).toContain("2 invited");
    expect(said(tree)).toContain(
      "People you invite get the invite link, ready to share once your Space is made.",
    );
    expect(said(inviteView().tree)).not.toContain("get the invite link");
    expect(rowOf(tree, "Invited Mum. Tap to undo")).toBeDefined();
    expect(rowOf(tree, "Invite Priya Nair")).toBeDefined();
    pressRow(tree, "Remove mei@example.com");
    expect(calls).toEqual(["remove mei@example.com"]);
    expect(said(tree)).toContain("mei@example.com");
  }
  useThemeKind("ios");
  const wrong = inviteView({ emailError: "Enter a valid email address." });
  expect(said(wrong.tree)).toContain("Enter a valid email address.");
});

test("Don't see your contact? opens a note about who is suggested, and closes it again", () => {
  useThemeKind("ios");
  const closed = inviteView();
  const note =
    "Only people you've messaged on WhatsApp, Instagram or Messenger appear here. You can also invite anyone by email or with the invite link.";
  expect(said(closed.tree)).not.toContain(note);
  pressRow(closed.tree, "Don't see your contact?");
  expect(closed.calls).toEqual(["note"]);
  const open = inviteView({ noteOpen: true });
  expect(said(open.tree)).toContain(note);
  // With no one to suggest, the section is just the way to the note.
  const none = inviteView({ contacts: [] });
  expect(said(none.tree)).not.toContain("From WhatsApp");
  expect(rowOf(none.tree, "Don't see your contact?")).toBeDefined();
});

function subscriptionView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    name: "Family",
    icon: null,
    chats: "3 chats",
    onNotNow: () => calls.push("not now"),
    onPlans: () => calls.push("plans"),
    onSubscribe: () => calls.push("subscribe"),
    subscribing: false,
    stuck: null,
    canSubscribe: true,
    status: "",
    onRestore: () => calls.push("restore"),
    note: "",
    ...extra,
  };
  return { calls, tree: draw(SubscriptionView, props) };
}

test("Your Space: the Space's header with its chosen icon, a plan card of placeholders, See all plans, Not now in the bar, and Subscribe", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = subscriptionView({
      icon: { icon: "heart", tone: 2 },
    });
    expect(progress(tree, "Step 4 of 4")).toBeDefined();
    expect(text(tree)).toContain("Family");
    expect(text(tree)).toContain("Your new Space · 3 chats");
    // The plan header shows the icon picked in step 2, not a generic initial.
    expect(symbols(tree, "heart")).toHaveLength(1);
    expect(text(tree)).toContain("[PRICE]");
    expect(text(tree)).toContain("/ month");
    for (const line of [
      "Shared memories across members",
      "Reply suggestions from shared memories",
      "Up to [N] members",
      "30-day recovery if you cancel",
    ])
      expect(text(tree)).toContain(line);
    expect(symbols(tree, "check")).toHaveLength(4);
    expect(text(tree)).toContain(
      "through the " +
        (kind === "android" ? "Google Play" : "App Store") +
        ". Cancel anytime.",
    );
    // Not now dismisses; it does not push All Plans, which only See all plans does.
    call(barButton(tree, "Not now"));
    call(pressable(tree, "See all plans"));
    call(pressable(tree, "Restore purchase"));
    expect(calls).toEqual(["not now", "plans", "restore"]);
    expect(primary(tree).props).toMatchObject({
      accessibilityLabel: "Subscribe",
      disabled: false,
    });
    call(primary(tree));
    expect(calls.at(-1)).toBe("subscribe");
    expect(decorations(tree)).toEqual([]);
  }
  // With no icon chosen the first letter of the name is drawn.
  useThemeKind("ios");
  expect(
    nodes(subscriptionView().tree, "Text").some((node) => text(node) === "F"),
  ).toBe(true);
});

test("Subscribe waits behind the system spinner while it runs, and past its budget the reason and the way on replace the spinner", () => {
  useThemeKind("ios");
  const busy = subscriptionView({ subscribing: true });
  expect(primary(busy.tree).props).toMatchObject({
    accessibilityLabel: "Subscribing…",
    disabled: true,
  });
  expect(waitFor(busy.tree, "Creating your Space…")).toHaveLength(1);
  // Past the budget (C131): no spinner, the reason and the fix, and Try again carries on from where it stopped.
  const reason =
    "Creating your Space is taking longer than it should. Check your connection and try again: nothing is repeated.";
  const stuck = subscriptionView({ stuck: "creation_timeout", status: reason });
  expect(waitFor(stuck.tree, "Creating your Space…")).toHaveLength(0);
  expect(text(stuck.tree)).toContain(reason);
  expect(primary(stuck.tree).props).toMatchObject({
    accessibilityLabel: "Try again",
    disabled: false,
  });
  call(primary(stuck.tree));
  expect(stuck.calls).toEqual(["subscribe"]);
  // Stuck while a new try runs shows the try, not the old stop.
  const retrying = subscriptionView({
    stuck: "creation_timeout",
    subscribing: true,
  });
  expect(primary(retrying.tree).props.accessibilityLabel).toBe("Subscribing…");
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
});

function plansView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    period: "monthly",
    onPeriod: (period: string) => calls.push(`period ${period}`),
    plan: "space",
    onPlan: (plan: string) => calls.push(`plan ${plan}`),
    onContinue: () => calls.push("continue"),
    subscribing: false,
    stuck: null,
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
    // The title is the bar's; the content starts below it.
    expect(text(tree)).not.toContain("All Plans");
    expect(
      nodes(tree, "ScrollView")[0]?.props.contentInsetAdjustmentBehavior,
    ).toBe("automatic");
    // The period, the two plan cards (read by their own text), the legal links
    // at the end of the content, then the bottom action.
    const labels = nodes(tree, "Pressable").map(
      (node) => node.props.accessibilityLabel,
    );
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
  useThemeKind("ios");
  const yearly = plansView({ period: "yearly", plan: "plus" });
  expect(text(yearly.tree)).toContain("/ year");
  expect(text(yearly.tree)).toContain("Billed once a year");
  expect(
    nodes(yearly.tree, "Text").filter((node) => text(node) === "Save [X]%"),
  ).toHaveLength(2);
  expect(primary(yearly.tree).props.accessibilityLabel).toBe(
    "Continue with Space Plus",
  );
  // Only the chosen card has a ring, and the cards hold no glass.
  const rings = nodes(yearly.tree, "View").filter(
    (node) =>
      styleOf(node).backgroundColor === env.theme.tokens.primary &&
      styleOf(node).padding === 3,
  );
  expect(rings).toHaveLength(1);
  expect(nodes(yearly.tree, "GlassView")).toHaveLength(0);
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

test("Continue waits while creating or without an account, past its budget it says why and offers Try again, a restore says so, and a legal link says its page is not published yet", () => {
  useThemeKind("ios");
  const busy = plansView({ subscribing: true });
  expect(primary(busy.tree).props).toMatchObject({
    accessibilityLabel: "Subscribing…",
    disabled: true,
  });
  expect(waitFor(busy.tree, "Creating your Space…")).toHaveLength(1);
  const stuck = plansView({
    stuck: "creation_timeout",
    status: "Creating your Space is taking longer than it should.",
  });
  expect(waitFor(stuck.tree, "Creating your Space…")).toHaveLength(0);
  expect(primary(stuck.tree).props).toMatchObject({
    accessibilityLabel: "Try again",
    disabled: false,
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
