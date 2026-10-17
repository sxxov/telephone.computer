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

// The form steps of the new Space flow (ui.md 3.9, C132): Space Details and
// Invite Members as native forms. The views are render-only; the screens' hooks
// feed them. The plan steps and the gift are in billing-plans-screens.

const flow = "groups/components/flow";
const DetailsView = await feature(`${flow}/DetailsView.tsx`, "DetailsView");
const InviteView = await feature(`${flow}/InviteView.tsx`, "InviteView");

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
      "To make memories, messages from these chats are processed on our servers and by OpenAI, then discarded. Only the memories are kept, and they're shared with the members you invite.",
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
