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
import { SHAPE_PATHS } from "../../../packages/client/messenger/src/ui/identity/shape/shapeArt";
import {
  decorations,
  draw,
  everyNode,
  modifiersOf,
  mount,
  nodes,
  pressable,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

// The form steps of the new Space flow (ui.md 3.9, C132) on the kit's flow
// page: Space Details and Invite Members as native forms. The views are
// render-only; the screens' hooks feed them. The plan steps and the gift are
// in billing-plans-screens and billing-gift. Structure and behaviour, not looks.

const flow = "groups/components/flow";
const DetailsView = await feature(`${flow}/DetailsView.tsx`, "DetailsView");
const InviteView = await feature(`${flow}/InviteView.tsx`, "InviteView");

const noop = () => undefined;
/** The text a native field holds, and whether it takes typing (the kit's text field). */
const typed = (field: r<Node>) =>
  (field.props.text as { get: () => string }).get();
const disabled = (field: r<Node>) =>
  modifiersOf(field).find((modifier) => modifier.$type === "disabled")
    ?.disabled;
const KINDS: ThemeKind[] = ["ios", "android"];
const SHARING_NOTE =
  "To make memories, messages from these chats are processed on our servers and by OpenAI, then discarded. Only the memories are kept, and they're shared with the members you invite.";

/** The expressive shapes a tree draws, as their SVG paths. */
const shapes = (tree: unknown): string[] =>
  nodes(tree, "Path").map((node) => String(node.props.d));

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

/** Every label a screen reader is given, in document order. */
const labelsOf = (tree: unknown) =>
  everyNode(tree).map((node: r<Node>) => node.props.accessibilityLabel);

test("Space Details: step 2 of 4, the icon with the (+) that chooses one (R3-47, no Add icon words), the labelled name field with its helper, and the sharing note in a callout under it (R3-48)", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = detailsView();
    expect(labelsOf(tree)).toContain("Step 2 of 4");
    // Back is the native stack's: the step draws no bar buttons of its own.
    expect(nodes(tree, "Stack.Toolbar")).toHaveLength(0);
    // The icon: the camera with the (+) at its corner, the button that starts choosing; no words under it.
    expect(symbols(tree, "camera")).toHaveLength(1);
    expect(symbols(tree, "add")).toHaveLength(1);
    expect(said(tree)).not.toContain("Add icon");
    call(pressable(tree, "Choose Space icon"));
    // The name field, labelled, with what members see under it; typing reaches the draft.
    const field =
      kind === "ios"
        ? nodes(tree, "SwiftTextField")[0]
        : nodes(tree, "TextField")[0];
    const label =
      kind === "ios"
        ? nodes(tree, "LabeledContent")[0]?.props.label
        : text(nodes(tree, "TextField.Label")[0]);
    expect(label).toBe("Space name");
    expect(said(tree)).toContain(
      "Members see this name. You can change it any time.",
    );
    if (kind === "ios") call(field!, "onTextChange", "Fam");
    else call(field!, "onValueChange", "Fam");
    // The note is a callout after the field, with its lock (the field's own line is its group's, AD0-109).
    const flat = everyNode(tree);
    const noteAt = flat.reduce(
      (last: number, node, index: number) =>
        text(node).includes(SHARING_NOTE) ? index : last,
      -1,
    );
    expect(noteAt).toBeGreaterThan(flat.indexOf(field!));
    expect(symbols(tree, "lock")).toHaveLength(1);
    // Choosing starts from the first glyph on the first colour.
    expect(calls).toEqual(["icon space blue", "name Fam"]);
    call(pressable(tree, "Continue"));
    expect(calls.at(-1)).toBe("continue");
    expect(decorations(tree)).toEqual([]);
  }
});

test("Continue waits for a name, and an unconfirmed creation fixes the name it will send again", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const blank = detailsView({ name: "", canContinue: false });
    expect(pressable(blank.tree, "Continue").props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    );
    const waiting = detailsView({ pendingName: "Family" });
    if (kind === "ios")
      expect(disabled(nodes(waiting.tree, "SwiftTextField")[0]!)).toBe(true);
    else expect(nodes(waiting.tree, "TextField")[0]?.props.enabled).toBe(false);
    expect(said(waiting.tree)).toContain("Creating “Family” was not confirmed");
    expect(said(waiting.tree)).toContain("only one Space is made");
    expect(said(waiting.tree)).not.toContain("You can change it any time");
  }
});

test("a chosen Space icon is changed by colour and glyph, or taken away", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = detailsView({
      icon: { glyph: "heart", color: "teal" },
    });
    expect(symbols(tree, "camera")).toHaveLength(0);
    expect(pressable(tree, "Teal colour").props.accessibilityState).toEqual(
      expect.objectContaining({ checked: true }),
    );
    expect(pressable(tree, "Heart icon").props.accessibilityState).toEqual(
      expect.objectContaining({ checked: true }),
    );
    call(pressable(tree, "Orange colour"));
    call(pressable(tree, "Briefcase icon"));
    call(pressable(tree, "Remove icon"));
    expect(calls).toEqual(["icon heart orange", "icon work teal", "icon none"]);
  }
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
  const page = mount(InviteView, props);
  return {
    calls,
    page,
    props,
    get tree() {
      return page.tree;
    },
  };
}

test("Invite Members: Skip in the bar, an address field with its add button, and the link that opens the share sheet, with Continue below", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = inviteView();
    // The page's title is the flow page's (the bar's large title on iOS, in content on Android).
    expect(
      [
        ...nodes(tree, "Stack.Screen").map((node) =>
          String((node.props.options as { title?: string }).title),
        ),
        text(tree),
      ].join("\n"),
    ).toContain("Invite Members");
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
    // Each address has its remove button, named by the address.
    call(pressable(tree, "Remove ada@example.com"));
    expect(calls).toEqual(["remove ada@example.com"]);
  }
});

test("an address typed is added with the field's add action or the keyboard's return, and the field empties once it is taken", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const view = inviteView();
    const ios = kind === "ios";
    const field = () =>
      nodes(view.tree, ios ? "SwiftTextField" : "TextField")[0]!;
    const type = (words: string) => {
      call(field(), ios ? "onTextChange" : "onValueChange", words);
      view.page.update(view.props);
    };
    // Nothing typed: nothing to add.
    expect(pressable(view.tree, "Add address").props.disabled).toBe(true);
    type("li@example.com");
    call(pressable(view.tree, "Add address"));
    view.page.update(view.props);
    expect(view.calls).toEqual(["add li@example.com"]);
    expect(pressable(view.tree, "Add address").props.disabled).toBe(true);
    // The keyboard's return adds too.
    type("mo@example.com");
    if (ios)
      (
        modifiersOf(field()).find((modifier) => modifier.$type === "onSubmit")
          ?.eventListener as () => void
      )();
    else (field().props.keyboardActions as { onDone: () => void }).onDone();
    expect(view.calls.at(-1)).toBe("add mo@example.com");
  }
});
