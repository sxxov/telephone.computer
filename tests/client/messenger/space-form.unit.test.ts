import { expect, test } from "bun:test";
import "./ui.support";
import "./space-native.support";
import {
  confirmDialogProps,
  type Confirmation,
} from "../../../packages/client/messenger/src/ui/form/confirm";
import {
  presentActions,
  tellOutcome,
  type ActionPresenter,
} from "../../../packages/client/messenger/src/ui/form/actions";
import { windowOf } from "../../../packages/client/messenger/src/ui/form/paging";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The native form's building blocks (C132) the Space flow and the Space screen
// draw with: a SwiftUI `Form` of sections and rows on iOS, a Compose list of
// Material 3 items on Android. The blocks are render-only.

const FormRow = await load("form/FormRow.tsx", "FormRow");
const FormSection = await load("form/FormSection.tsx", "FormSection");
const FormToggle = await load("form/FormToggle.tsx", "FormToggle");
const FormField = await load("form/FormField.tsx", "FormField");
const FormProgress = await load("form/FormProgress.tsx", "FormProgress");
const FormCustom = await load("form/FormCustom.tsx", "FormCustom");
const FormScreen = await load("form/FormScreen.tsx", "FormScreen");

const noop = () => undefined;
const call = (node: r<Node>, prop = "onPress", ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => void)(...args);
const one = (tree: unknown, type: string): Node => {
  const found = nodes(tree, type);
  expect(found).toHaveLength(1);
  return found[0]!;
};
const fontOf = (node: r<Node>) => modifierOf(node, "font");
/** The corners a Compose segment is clipped to. */
const cornersOf = (node: r<Node>) =>
  (modifierOf(node, "clip").shape as { corners: unknown }).corners;
const colorOf = (node: r<Node>) => modifierOf(node, "foregroundStyle").style;

test("an iOS row is a plain SwiftUI button over its content, labelled with what it draws, and a row without a press is information", () => {
  useThemeKind("ios");
  const pressed: string[] = [];
  const row = draw(FormRow, {
    title: "Ada",
    subtitle: "Member",
    value: "12",
    leading: createElement("View", { testID: "avatar" }),
    onPress: () => pressed.push("ada"),
  });
  const button = one(row, "SwiftButton");
  expect(modifierOf(button, "buttonStyle").style).toBe("plain");
  expect(modifierOf(button, "accessibilityLabel").label).toBe(
    "Ada, Member, 12",
  );
  expect(modifierOf(button, "disabled").disabled).toBe(false);
  call(button);
  expect(pressed).toEqual(["ada"]);
  // The title and the subtitle follow the system's text styles, the subtitle in the quiet colour.
  const [title, subtitle, value] = nodes(row, "SwiftText");
  expect(text(title)).toBe("Ada");
  expect(fontOf(title!).textStyle).toBe("body");
  expect(text(subtitle)).toBe("Member");
  expect(fontOf(subtitle!).textStyle).toBe("footnote");
  expect(colorOf(subtitle!)).toBe(env.theme.tokens.mutedForeground);
  expect(text(value)).toBe("12");
  // A leading React Native view is hosted in the row, at its own size.
  const hosted = one(row, "SwiftRNHostView");
  expect(hosted.props.matchContents).toBe(true);
  expect(nodes(row, "View")[0]?.props.testID).toBe("avatar");
  // Nothing to press: no button, one element for a screen reader.
  const info = draw(FormRow, { title: "Active.", subtitle: "Since May" });
  expect(nodes(info, "SwiftButton")).toHaveLength(0);
  const [wrapper] = nodes(info, "HStack");
  expect(modifierOf(wrapper!, "accessibilityElement").children).toBe("combine");
  expect(modifierOf(wrapper!, "accessibilityLabel").label).toBe(
    "Active., Since May",
  );
});

test("an iOS row ends in a check when picked, a spinner while working, or a chevron, and is red, tinted or quiet by its tone", () => {
  useThemeKind("ios");
  const names = (props: r<Record<string, unknown>>) =>
    nodes(
      draw(FormRow, { title: "Chat", onPress: noop, ...props }),
      "SwiftImage",
    ).map((image) => image.props.systemName);
  expect(names({ selected: true })).toEqual(["checkmark"]);
  expect(names({ selected: false })).toEqual([]);
  expect(names({ chevron: true })).toEqual(["chevron.forward"]);
  expect(
    nodes(
      draw(FormRow, { title: "x", busy: true, onPress: noop }),
      "ProgressView",
    ),
  ).toHaveLength(1);
  const titleColor = (props: r<Record<string, unknown>>) =>
    modifiersOf(
      nodes(draw(FormRow, { title: "x", ...props }), "SwiftText")[0]!,
    ).find((modifier) => modifier.$type === "foregroundStyle")?.style;
  const { tokens } = env.theme;
  expect(titleColor({})).toBeUndefined();
  expect(titleColor({ tone: "tint" })).toBe(tokens.primary);
  expect(titleColor({ tone: "destructive" })).toBe(tokens.destructive);
  expect(titleColor({ tone: "tint", disabled: true })).toBe(
    tokens.disabledForeground,
  );
  // A disabled row's button is disabled.
  const off = draw(FormRow, { title: "x", disabled: true, onPress: noop });
  expect(modifierOf(one(off, "SwiftButton"), "disabled").disabled).toBe(true);
});

test("an iOS row swipes from the trailing edge, the destructive action first, and reads the next page when it appears", () => {
  useThemeKind("ios");
  const calls: string[] = [];
  const row = draw(FormRow, {
    title: "Ada",
    onPress: noop,
    swipe: [
      { label: "Archive", onPress: () => calls.push("archive") },
      {
        label: "Remove",
        destructive: true,
        onPress: () => calls.push("remove"),
      },
    ],
    onAppear: () => calls.push("appeared"),
  });
  const swipe = one(row, "SwipeActions");
  expect(nodes(swipe, "SwipeActions.Actions")[0]?.props.edge).toBe("trailing");
  const buttons = nodes(one(row, "SwipeActions.Actions"), "SwiftButton");
  expect(buttons.map((button) => button.props.label)).toEqual([
    "Remove",
    "Archive",
  ]);
  expect(buttons[0]?.props.role).toBe("destructive");
  expect(buttons[1]?.props.role).toBeUndefined();
  call(buttons[0]!);
  call(buttons[1]!);
  expect(calls).toEqual(["remove", "archive"]);
  (
    modifierOf(nodes(row, "SwiftButton")[0]!, "onAppear")
      .eventListener as () => void
  )();
  expect(calls.at(-1)).toBe("appeared");
  // Without swipe actions the row is bare.
  expect(
    nodes(draw(FormRow, { title: "x", onPress: noop }), "SwipeActions"),
  ).toHaveLength(0);
});

test("an Android row is a Material 3 list item, clickable when it has a press, with a checkbox that takes no tap of its own", () => {
  useThemeKind("android");
  const pressed: string[] = [];
  const row = draw(FormRow, {
    title: "Ada",
    subtitle: "Member",
    leading: createElement("View", { testID: "avatar" }),
    selected: true,
    onPress: () => pressed.push("ada"),
  });
  const item = one(row, "ListItem");
  const click = modifierOf(item, "clickable");
  (click.eventListener as () => void)();
  expect(pressed).toEqual(["ada"]);
  expect(modifierOf(item, "semantics").contentDescription).toBe("Ada, Member");
  expect(text(one(row, "ListItem.HeadlineContent"))).toBe("Ada");
  expect(text(one(row, "ListItem.SupportingContent"))).toBe("Member");
  expect(one(row, "ComposeRNHostView").props.matchContents).toBe(true);
  // The mark is Material's checkbox, ticked, with no change handler: the row's tap picks.
  const box = one(one(row, "ListItem.TrailingContent"), "Checkbox");
  expect(box.props.value).toBe(true);
  expect(box.props.onCheckedChange).toBeUndefined();
  expect(
    one(
      draw(FormRow, { title: "x", selected: false, onPress: noop }),
      "Checkbox",
    ).props.value,
  ).toBe(false);
  // No chevrons, no swipe on Android; a plain row has no click; a disabled one neither.
  const plain = draw(FormRow, {
    title: "x",
    chevron: true,
    swipe: [{ label: "a", onPress: noop }],
  });
  expect(nodes(plain, "ListItem.TrailingContent")).toHaveLength(0);
  expect(nodes(plain, "SwipeActions")).toHaveLength(0);
  expect(modifiersOf(one(plain, "ListItem")).map((m) => m.$type)).toEqual([
    "semantics",
  ]);
  const off = draw(FormRow, { title: "x", disabled: true, onPress: noop });
  expect(modifiersOf(one(off, "ListItem")).map((m) => m.$type)).toEqual([
    "semantics",
  ]);
  // A value and a spinner end the row; the title's colour follows the tone.
  expect(
    text(
      one(
        draw(FormRow, { title: "x", value: "12" }),
        "ListItem.TrailingContent",
      ),
    ),
  ).toBe("12");
  expect(
    nodes(draw(FormRow, { title: "x", busy: true }), "CircularProgress"),
  ).toHaveLength(1);
  const { tokens } = env.theme;
  const colors = (props: r<Record<string, unknown>>) =>
    one(draw(FormRow, { title: "x", ...props }), "ListItem").props.colors;
  expect(colors({ tone: "tint" })).toMatchObject({
    contentColor: tokens.primary,
    containerColor: "transparent",
  });
  expect(colors({ tone: "destructive" })).toMatchObject({
    contentColor: tokens.destructive,
  });
  expect(colors({ disabled: true })).toMatchObject({
    contentColor: tokens.disabledForeground,
  });
});

test("a section is SwiftUI's Section on iOS and a titled segmented list on Android, the outer corners large and the inner small", () => {
  useThemeKind("ios");
  const rows = ["a", "b", "c"].map((title) =>
    createElement(FormRow, { title }),
  );
  const ios = draw(FormSection, {
    title: "Members",
    footer: "Newest first",
    children: rows,
  });
  const section = one(ios, "Section");
  expect(section.props.title).toBe("Members");
  expect(text(section.props.footer)).toBe("Newest first");
  expect(nodes(ios, "SwiftButton")).toHaveLength(0);
  expect(nodes(ios, "HStack").length).toBeGreaterThanOrEqual(3);
  const bare = draw(FormSection, { children: rows });
  expect(one(bare, "Section").props.title).toBeUndefined();
  expect(one(bare, "Section").props.footer).toBeUndefined();
  useThemeKind("android");
  const android = draw(FormSection, {
    title: "Members",
    footer: "Newest first",
    children: [...rows, null, false],
  });
  const columns = nodes(android, "Column");
  // The header, one segment for each row, and the footer; a missing row leaves no empty segment.
  expect(columns).toHaveLength(5);
  expect(text(columns[0])).toBe("Members");
  expect(text(columns[4])).toBe("Newest first");
  const outer = env.theme.radius.card;
  const corners = columns.slice(1, 4).map((column) => cornersOf(column));
  expect(corners).toEqual([
    { topStart: outer, topEnd: outer, bottomStart: 4, bottomEnd: 4 },
    { topStart: 4, topEnd: 4, bottomStart: 4, bottomEnd: 4 },
    { topStart: 4, topEnd: 4, bottomStart: outer, bottomEnd: outer },
  ]);
  for (const column of columns.slice(1, 4))
    expect(modifierOf(column, "background").color).toBe(env.theme.tokens.card);
  // A one-row section is rounded all round; it opens with the group gap, untitled.
  const single = nodes(
    draw(FormSection, { children: rows.slice(0, 1) }),
    "Column",
  );
  expect(text(single[0])).toBe("");
  expect(cornersOf(single[1]!)).toEqual({
    topStart: outer,
    topEnd: outer,
    bottomStart: outer,
    bottomEnd: outer,
  });
});

test("a switch row is SwiftUI's Toggle on iOS and a list item that flips its switch on Android", () => {
  useThemeKind("ios");
  const changed: boolean[] = [];
  const props = {
    label: "Select all chats",
    subtitle: "Includes chats you link later",
    value: false,
    onValueChange: (value: boolean) => changed.push(value),
  };
  const ios = draw(FormToggle, props);
  const toggle = one(ios, "Toggle");
  expect(toggle.props.isOn).toBe(false);
  expect(nodes(toggle, "SwiftText").map((node) => text(node))).toEqual([
    "Select all chats",
    "Includes chats you link later",
  ]);
  call(toggle, "onIsOnChange", true);
  expect(modifierOf(toggle, "disabled").disabled).toBe(false);
  expect(
    modifierOf(
      one(draw(FormToggle, { ...props, disabled: true }), "Toggle"),
      "disabled",
    ).disabled,
  ).toBe(true);
  useThemeKind("android");
  const android = draw(FormToggle, { ...props, value: true });
  const item = one(android, "ListItem");
  (modifierOf(item, "clickable").eventListener as () => void)();
  expect(changed).toEqual([true, false]);
  expect(modifierOf(item, "semantics").contentDescription).toBe(
    "Select all chats, Includes chats you link later",
  );
  const switchNode = one(android, "ComposeSwitch");
  expect(switchNode.props).toMatchObject({ value: true, enabled: true });
  expect(switchNode.props.onCheckedChange).toBeUndefined();
  const off = draw(FormToggle, { ...props, disabled: true });
  expect(modifiersOf(one(off, "ListItem")).map((m) => m.$type)).toEqual([
    "semantics",
  ]);
  expect(one(off, "ComposeSwitch").props.enabled).toBe(false);
});

test("a field row that keeps its own text is the kit's text field: labelled, the keyboard, capitals and action key of its kind, and it starts again from its first text on a new reset key", () => {
  const submitted: string[] = [];
  const props = {
    label: "Email",
    placeholder: "name@example.com",
    initial: "",
    onChange: noop,
    onSubmit: (typed: string) => submitted.push(typed),
    kind: "email",
    maxLength: 80,
    resetKey: 2,
  };
  useThemeKind("ios");
  const ios = draw(FormField, props);
  expect(one(ios, "LabeledContent").props.label).toBe("Email");
  const input = one(ios, "SwiftTextField");
  expect(input.props).toMatchObject({
    placeholder: "name@example.com",
    maxLength: 80,
  });
  expect(modifierOf(input, "keyboardType").keyboardType).toBe("email-address");
  expect(
    modifierOf(input, "textInputAutocapitalization").autocapitalization,
  ).toBe("never");
  (modifierOf(input, "onSubmit").eventListener as () => void)();
  expect(submitted).toEqual([""]);
  const name = one(
    draw(FormField, {
      label: "Space name",
      initial: "Fam",
      onChange: noop,
      disabled: true,
    }),
    "SwiftTextField",
  );
  expect((name.props.text as { get: () => string }).get()).toBe("Fam");
  expect(modifierOf(name, "disabled").disabled).toBe(true);
  expect(modifierOf(name, "keyboardType").keyboardType).toBe("default");
  expect(name.props.maxLength).toBeUndefined();
  useThemeKind("android");
  const android = draw(FormField, props);
  expect(text(one(android, "OutlinedTextField.Label"))).toBe("Email");
  expect(one(android, "OutlinedTextField").props.keyboardOptions).toMatchObject(
    { capitalization: "none", keyboardType: "email" },
  );
  // A new reset key empties what was typed: the field starts again from its first text.
  useThemeKind("ios");
  const shown = mount(FormField, { ...props, initial: "" });
  call(one(shown.tree, "SwiftTextField"), "onTextChange", "aisha@");
  shown.flush();
  shown.update({ ...props, initial: "", resetKey: 3 });
  shown.flush();
  const box = one(shown.tree, "SwiftTextField").props.text as {
    get: () => string;
  };
  expect(box.get()).toBe("");
});

test("a progress row is the system progress view over its words, waiting while nothing is known, and says its percentage", () => {
  useThemeKind("ios");
  const half = draw(FormProgress, {
    title: "1,240 of 18,000 messages read",
    fraction: 0.5,
    note: "12 messages could not be read",
  });
  const bar = one(half, "ProgressView");
  expect(bar.props.value).toBe(0.5);
  expect(modifierOf(bar, "progressViewStyle").style).toBe("linear");
  // VoiceOver reads the row as one element, the line under the bar included (DR-09).
  expect(modifierOf(one(half, "VStack"), "accessibilityLabel").label).toBe(
    "1,240 of 18,000 messages read, 50 percent, 12 messages could not be read",
  );
  expect(nodes(half, "SwiftText").map((node) => text(node))).toEqual([
    "1,240 of 18,000 messages read",
    "12 messages could not be read",
  ]);
  const waiting = draw(FormProgress, {
    title: "Looking for messages to read",
    fraction: null,
  });
  expect(one(waiting, "ProgressView").props.value).toBeUndefined();
  expect(modifierOf(one(waiting, "VStack"), "accessibilityLabel").label).toBe(
    "Looking for messages to read",
  );
  useThemeKind("android");
  const android = draw(FormProgress, {
    title: "Read",
    fraction: 0.25,
    note: null,
  });
  expect(one(android, "LinearProgress").props.progress).toBe(0.25);
  expect(
    modifierOf(one(android, "ListItem"), "semantics").contentDescription,
  ).toBe("Read, 25 percent");
  expect(
    one(draw(FormProgress, { title: "x", fraction: null }), "LinearProgress")
      .props.progress,
  ).toBeUndefined();
});

test("a form fills its screen in a host, ends above the bottom action (iOS: runs under it with room to scroll clear), and hosts a React Native view at its width", () => {
  useThemeKind("ios");
  const ios = draw(FormScreen, {
    bottomInset: 90,
    children: createElement(FormSection, { children: [] }),
  });
  const host = one(ios, "SwiftHost");
  // iOS: the form runs under the floating buttons (ui.md 6.5) and ends with an empty section of their height.
  expect(host.props.style).toEqual([{ flex: 1, marginBottom: 0 }, undefined]);
  const form = one(host, "Form");
  const room = nodes(form, "Spacer").at(-1);
  expect(modifierOf(room!, "frame")).toMatchObject({ height: 90 });
  expect(modifierOf(room!, "listRowBackground").color).toBe("clear");
  useThemeKind("android");
  const android = draw(FormScreen, {
    children: createElement(FormSection, { children: [] }),
  });
  const list = one(android, "LazyColumn");
  expect(list.props.contentPadding).toMatchObject({ start: 16, end: 16 });
  expect(list.props.verticalArrangement).toEqual({ spacedBy: 2 });
  expect((one(android, "ComposeHost").props.style as unknown[])[0]).toEqual({
    flex: 1,
    marginBottom: 0,
  });
  // A React Native view in the form is hosted by the platform's own host, taking its height from the view.
  const custom = createElement("View", { testID: "picker" });
  useThemeKind("ios");
  expect(
    one(draw(FormCustom, { children: custom }), "SwiftRNHostView").props
      .matchContents,
  ).toEqual({ vertical: true });
  useThemeKind("android");
  expect(
    one(draw(FormCustom, { children: custom }), "ComposeRNHostView").props
      .matchContents,
  ).toEqual({ vertical: true });
  expect(
    everyNode(draw(FormCustom, { children: custom })).some(
      (node) => node.props.testID === "picker",
    ),
  ).toBe(true);
  // Compose lays the hosted view out at the view's own width, so on Android it sits in a root of the form's
  // width, the screen less the list's side padding. iOS's host does the same (DR-09), so there the root is the
  // row's width: the window less the form's margins and the row's insets (16 each at this width), or less the
  // margins only for a row with no insets (`bare`), or the window for a full-width one.
  const widths = (kind: "ios" | "android") => {
    useThemeKind(kind);
    return everyNode(draw(FormCustom, { children: custom }))
      .map(
        (node) => (node.props.style as { width?: number } | undefined)?.width,
      )
      .filter((width) => width !== undefined);
  };
  expect(widths("android")).toEqual([env.window.width - 32]);
  expect(widths("ios")).toEqual([env.window.width - 64]);
  const iosWidth = (props: r<Record<string, unknown>>) =>
    everyNode(draw(FormCustom, { children: custom, ...props }))
      .map(
        (node) => (node.props.style as { width?: number } | undefined)?.width,
      )
      .filter((width) => width !== undefined);
  expect(iosWidth({ bare: true })).toEqual([env.window.width - 32]);
  expect(iosWidth({ bare: true, full: true })).toEqual([env.window.width]);
});

test("a confirmation becomes a dialog whose every action closes it first and runs with the text typed", () => {
  const log: string[] = [];
  const on = {
    onText: (value: string) => log.push(`text ${value}`),
    close: () => log.push("close"),
  };
  expect(confirmDialogProps(null, "", on)).toMatchObject({
    visible: false,
    title: "",
    actions: [],
  });
  const asked: Confirmation = {
    title: "Remove Ada from the Space?",
    message: "They lose access.",
    actions: [
      {
        label: "Remove",
        tone: "destructive",
        run: (typed) => log.push(`run ${typed}`),
      },
    ],
  };
  const plain = confirmDialogProps(asked, "", on);
  expect(plain).toMatchObject({
    visible: true,
    title: "Remove Ada from the Space?",
    message: "They lose access.",
  });
  expect(plain.field).toBeUndefined();
  expect(plain.actions).toHaveLength(1);
  expect(plain.actions[0]).toMatchObject({
    label: "Remove",
    tone: "destructive",
  });
  plain.actions[0]!.onPress();
  plain.onCancel();
  expect(log).toEqual(["close", "run ", "close"]);
  log.length = 0;
  const prompt = confirmDialogProps(
    {
      title: "Invite by email",
      field: { label: "Email to invite", autoCapitalize: "none" },
      actions: [
        { label: "Invite", run: (typed) => log.push(`invite ${typed}`) },
      ],
    },
    "mei@example.com",
    on,
  );
  expect(prompt.field).toMatchObject({
    label: "Email to invite",
    value: "mei@example.com",
    autoCapitalize: "none",
  });
  expect(prompt.message).toBeUndefined();
  prompt.field?.onChangeText("x");
  prompt.actions[0]!.onPress();
  expect(log).toEqual(["text x", "close", "invite mei@example.com"]);
  expect(prompt.actions[0]?.tone).toBeUndefined();
});

function presenter() {
  const log: string[] = [];
  const fake: ActionPresenter = {
    sheet: (title, options, cancelIndex, destructiveIndex, onChoose) => {
      log.push(
        `sheet ${title} [${options.join("|")}] cancel ${String(cancelIndex)} destructive ${String(destructiveIndex)}`,
      );
      choose.sheet = onChoose;
    },
    alert: (title, buttons, message) => {
      log.push(
        `alert ${title} [${buttons.map((b) => `${b.text}:${b.style}`).join("|")}] ${message ?? ""}`,
      );
      choose.alert = buttons;
    },
    share: (message) => log.push(`share ${message}`),
  };
  const choose: {
    sheet?: (index: number) => void;
    alert?: readonly { text: string; onPress?: () => void }[];
  } = {};
  return { fake, log, choose };
}

test("a row's actions are an action sheet on iOS and an alert with a button each on Android, the destructive one last before Cancel", () => {
  const ran: string[] = [];
  const actions = [
    {
      label: "Remove from Space",
      destructive: true,
      onPress: () => ran.push("remove"),
    },
    { label: "Make admin", onPress: () => ran.push("admin") },
  ];
  const ios = presenter();
  presentActions(ios.fake, "ios", "Ada", actions);
  expect(ios.log).toEqual([
    "sheet Ada [Make admin|Remove from Space|Cancel] cancel 2 destructive 1",
  ]);
  ios.choose.sheet?.(1);
  ios.choose.sheet?.(0);
  // Cancel is the last index and runs nothing.
  ios.choose.sheet?.(2);
  expect(ran).toEqual(["remove", "admin"]);
  const harmless = presenter();
  presentActions(harmless.fake, "ios", "Ada", [
    { label: "Make admin", onPress: noop },
  ]);
  expect(harmless.log).toEqual([
    "sheet Ada [Make admin|Cancel] cancel 1 destructive undefined",
  ]);
  const android = presenter();
  presentActions(android.fake, "android", "Ada", actions);
  expect(android.log).toEqual([
    "alert Ada [Make admin:default|Remove from Space:destructive|Cancel:cancel] ",
  ]);
  android.choose.alert?.[1]?.onPress?.();
  expect(ran.at(-1)).toBe("remove");
  expect(android.choose.alert?.[2]?.onPress).toBeUndefined();
  // How something ended is a system alert with its one OK.
  const told = presenter();
  tellOutcome(told.fake, "Resubscribe", "Your Space is paid again.");
  expect(told.log).toEqual([
    "alert Resubscribe [OK:default] Your Space is paid again.",
  ]);
});

test("a long list is drawn a window at a time: the first hundred rows, then a hundred more with each page", () => {
  expect(windowOf(0, 1)).toEqual({ shown: 0, more: false });
  expect(windowOf(40, 1)).toEqual({ shown: 40, more: false });
  expect(windowOf(100, 1)).toEqual({ shown: 100, more: false });
  expect(windowOf(101, 1)).toEqual({ shown: 100, more: true });
  expect(windowOf(5000, 3)).toEqual({ shown: 300, more: true });
  expect(windowOf(5000, 50)).toEqual({ shown: 5000, more: false });
});
