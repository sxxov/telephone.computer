import { expect, test } from "bun:test";
import "./ui.support";
import {
  barButton,
  call,
  formRows,
  pressRow,
  primary,
  progress,
  said,
  waitFor,
} from "./space-native.support";
import { feature } from "./chats.support";
import {
  decorations,
  draw,
  modifiersOf,
  nodes,
  pressable,
  symbols,
  text,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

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

function inviteView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    addresses: [],
    onAdd: (typed: string) => {
      calls.push(`add ${typed}`);
      return true;
    },
    onRemove: (address: r<{ email: string }>) =>
      calls.push(`remove ${address.email}`),
    emailError: undefined,
    onShareLink: () => calls.push("share"),
    onSkip: () => calls.push("skip"),
    onContinue: () => calls.push("continue"),
    ...extra,
  };
  return { calls, tree: draw(InviteView, props) };
}

test("Invite Members: Skip in the bar, an address field with its add button, and the link that opens the share sheet, with Continue below", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = inviteView();
    expect(said(tree)).not.toContain("Invite Members");
    expect(said(tree)).toContain("Step 3 of 4");
    call(barButton(tree, "Skip"));
    // Skip is a text button at the end of the bar, and nothing at the start: back is the system's.
    expect(
      nodes(tree, "Stack.Toolbar").map((node) => node.props.placement),
    ).toEqual(["right"]);
    expect(said(tree)).toContain(
      "Invites go out when your Space is made. Each person sees theirs in the app when they sign in with that address.",
    );
    // The link is a row that opens the system share sheet, never a checkbox (C137).
    pressRow(tree, "Share invite link");
    expect(nodes(tree, "Checkbox")).toHaveLength(0);
    expect(said(tree)).not.toMatch(/Suggested from your chats|code/u);
    expect(calls).toEqual(["skip", "share"]);
    expect(primary(tree).props.accessibilityLabel).toBe("Continue");
    // Continue is never disabled: inviting is optional.
    expect(primary(tree).props.disabled).toBe(false);
    call(primary(tree));
    expect(calls.at(-1)).toBe("continue");
  }
});

test("the addresses added are listed each with its remove button, and a wrong one is said under the field", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { tree, calls } = inviteView({
      addresses: [
        { key: "mei@example.com", email: "mei@example.com", removing: false },
        { key: "ada@example.com", email: "ada@example.com", removing: false },
      ],
      emailError: "That address is already on the list.",
    });
    expect(said(tree)).toContain("mei@example.com");
    expect(said(tree)).toContain("That address is already on the list.");
    // The remove button: SwiftUI's plain button on iOS, Material's icon button on Android.
    if (kind === "ios") pressRow(tree, "Remove ada@example.com");
    else {
      const remove = nodes(tree, "IconButton").find((node) =>
        modifiersOf(node).some(
          (modifier) =>
            modifier.$type === "semantics" &&
            modifier.contentDescription === "Remove ada@example.com",
        ),
      );
      call(remove!, "onClick");
    }
    expect(calls).toEqual(["remove ada@example.com"]);
    if (kind === "ios") {
      // The system's text field adds with the plus button and with the keyboard's Done.
      const field = nodes(tree, "SwiftTextField")[0]!;
      expect(field.props.placeholder).toBe("name@example.com");
      call(field, "onTextChange", "li@example.com");
      pressRow(tree, "Add address");
      expect(calls.at(-1)).toBe("add li@example.com");
    } else {
      const field = nodes(tree, "OutlinedTextField")[0]!;
      expect(field.props.keyboardOptions).toMatchObject({
        keyboardType: "email",
        capitalization: "none",
      });
      call(field, "onValueChange", "li@example.com");
      (field.props.keyboardActions as { onDone: () => void }).onDone();
      expect(calls.at(-1)).toBe("add li@example.com");
    }
  }
});
