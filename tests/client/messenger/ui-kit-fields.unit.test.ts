import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  load,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { nativeTexts } from "./ui-native.support";
import { glyphOf } from "./ui-glyph.support";
import { folderContract, kitModule, noop } from "./ui-kit.support";

// RFC §7.4: TextField, MessageInput, SearchField, AddressField, PhoneNumberField; and the search field's handle (UL-20).
const RFC = [
  "AddressField",
  "FieldClear",
  "MessageInput",
  "PhoneNumberField",
  "SearchField",
  "TextField",
  "useSearchHandle",
];

folderContract("fields", RFC, {
  AddressField: {
    props: {
      label: "Email",
      kind: "email",
      value: "",
      onChange: noop,
      addLabel: "Add",
      onAdd: noop,
      entries: [{ key: "a", label: "aisha@example.com" }],
      onRemove: noop,
    },
    shows: "aisha@example.com",
  },
  FieldClear: { props: { label: "Clear", onPress: noop } },
  MessageInput: {
    props: { value: "", onChange: noop, placeholder: "Message" },
    shows: "Message",
  },
  PhoneNumberField: {
    props: {
      label: "Phone number",
      value: { country: "MY", number: "123" },
      onChange: noop,
      countries: [{ code: "MY", name: "Malaysia", dial: "+60" }],
    },
    shows: "+60",
  },
  SearchField: {
    props: {
      value: "",
      onChange: noop,
      placeholder: "Search",
      placement: "inPicker",
    },
    shows: "Search",
  },
  TextField: {
    props: {
      label: "Name",
      value: "Aisha",
      onChange: noop,
      kind: "name",
      error: "Enter a name",
    },
    shows: "Enter a name",
  },
  useSearchHandle: { hook: true, quiet: true, props: {} },
});

const fields = await kitModule("fields/index.ts");
const TextField = fields.TextField as Component;
const MessageInput = fields.MessageInput as Component;
const AddressField = fields.AddressField as Component;
const PhoneNumberField = fields.PhoneNumberField as Component;
const FormSection = await load("lists/native/SectionNative.tsx", "FormSection");

const one = (tree: unknown, type: string): Node => {
  const found = nodes(tree, type);
  expect({ type, count: found.length }).toEqual({ type, count: 1 });
  return found[0]!;
};
const call = (node: r<Node>, prop: string, ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => void)(...args);
const types = (node: r<Node>) =>
  modifiersOf(node).map((modifier) => modifier.$type);
/** A native button found by its label, pressed: `pressable` gives it as a `Pressable`. */
const press = (node: r<Node>) => call(node, "onPress");
/** The `Pressable` a screen reader finds whose label holds these words. */
const labelled = (tree: unknown, words: string): Node => {
  const found = nodes(tree, "Pressable").find((node) =>
    String(node.props.accessibilityLabel ?? "").includes(words),
  );
  if (found === undefined) throw new Error(`Nothing pressable says ${words}`);
  return found;
};

const FULL = {
  label: "Phone number",
  value: "12 345",
  onChange: noop,
  kind: "phone",
  placeholder: "12 345 6789",
  prefix: "+60",
  supporting: "WhatsApp sends a code here.",
  maxLength: 20,
};

test("a text field is the system's labelled row on iOS: the prefix, the field and its action share the row, and the line under it is quiet or destructive", () => {
  useThemeKind("ios");
  const pressed: string[] = [];
  const tree = draw(TextField, {
    ...FULL,
    trailingAction: {
      label: "Add number",
      icon: "add",
      onPress: () => pressed.push("add"),
    },
  });
  expect(one(tree, "LabeledContent").props.label).toBe("Phone number");
  const row = one(tree, "HStack");
  expect(text(nodes(row, "SwiftText")[0])).toBe("+60");
  expect(one(row, "SwiftTextField").props).toMatchObject({
    placeholder: "12 345 6789",
    maxLength: 20,
  });
  const add = pressable(tree, "Add number");
  expect(one(add, "SwiftImage").props.systemName).toBe("plus");
  // The mark is subordinate to the words (C147-3 New C): the trailing size (ink about 0.6 em) in the secondary tone.
  const mark = one(add, "SwiftImage");
  expect(modifierOf(mark, "font").size).toBeCloseTo(
    glyphOf("trailing").box * 0.92,
    5,
  );
  expect(modifierOf(mark, "foregroundStyle").style).toBe(
    env.theme.color.text.secondary,
  );
  press(add);
  expect(pressed).toEqual(["add"]);
  const line = (extra: r<Record<string, unknown>>) =>
    modifierOf(
      nodes(draw(TextField, { ...FULL, ...extra }), "SwiftText").at(-1)!,
      "foregroundStyle",
    ).style;
  expect(line({})).toBe(env.theme.color.text.secondary);
  expect(line({ error: "Too short" })).toBe(env.theme.color.status.destructive);
  // An error replaces the supporting line, and VoiceOver reads it as the field's hint.
  const wrong = draw(TextField, { ...FULL, error: "Too short" });
  expect(text(wrong)).not.toContain("WhatsApp sends");
  expect(
    modifierOf(one(wrong, "SwiftTextField"), "accessibilityHint").hint,
  ).toBe("Too short");
  // A plain field is the row's only content, with no prefix, action or line.
  const plain = draw(TextField, { label: "Name", value: "", onChange: noop });
  expect(nodes(one(plain, "HStack"), "SwiftTextField")).toHaveLength(1);
  expect(nodes(plain, "SwiftText")).toHaveLength(0);
  expect(nodes(plain, "SwiftButton")).toHaveLength(0);
});

test("a text field is Material's filled field on Android with no line at rest (AD0-71), coloured from the roles, with its prefix, trailing action, supporting line and error", () => {
  useThemeKind("android");
  const pressed: string[] = [];
  const tree = draw(TextField, {
    ...FULL,
    error: "Too short",
    trailingAction: { label: "Paste", onPress: () => pressed.push("paste") },
  });
  const field = one(tree, "TextField");
  expect(field.props).toMatchObject({
    singleLine: true,
    isError: true,
    maxLength: 20,
    keyboardOptions: { keyboardType: "phone", capitalization: "none" },
  });
  expect(text(one(tree, "TextField.Prefix"))).toBe("+60");
  expect(text(one(tree, "TextField.Placeholder"))).toBe("12 345 6789");
  const paste = one(one(tree, "TextField.TrailingIcon"), "TextButton");
  expect(text(paste)).toBe("Paste");
  call(paste, "onClick");
  expect(pressed).toEqual(["paste"]);
  const line = one(tree, "TextField.SupportingText");
  expect(text(line)).toBe("Too short");
  expect(nodes(line, "ComposeText")[0]?.props.color).toBe(
    env.theme.color.status.destructive,
  );
  const { color } = env.theme;
  expect(field.props.colors).toMatchObject({
    focusedContainerColor: "transparent",
    focusedTextColor: color.text.primary,
    unfocusedLabelColor: color.text.secondary,
    // Focus is the caret and the label, never a rule across the group (AD1-21).
    focusedLabelColor: color.text.primary,
    focusedIndicatorColor: "transparent",
    unfocusedIndicatorColor: "transparent",
    errorIndicatorColor: color.status.destructive,
    focusedPrefixColor: color.text.primary,
  });
  // An icon action is Material's icon button, named by its label; a disabled field takes no press there either.
  const icon = draw(TextField, {
    ...FULL,
    disabled: true,
    trailingAction: { label: "Add number", icon: "add", onPress: noop },
  });
  expect(one(icon, "TextField").props.enabled).toBe(false);
  const button = one(icon, "IconButton");
  expect(modifierOf(button, "semantics").contentDescription).toBe("Add number");
  expect(button.props.enabled).toBe(false);
});

test("each kind of text field asks both platforms for its keyboard, capitals and autofill", () => {
  const kinds = {
    text: ["default", "sentences", "text", "sentences", undefined],
    name: ["default", "words", "text", "words", "name"],
    email: ["email-address", "never", "email", "none", "emailAddress"],
    phone: ["phone-pad", "never", "phone", "none", "tel-national"],
    number: ["numeric", "never", "number", "none", undefined],
    code: ["numeric", "never", "number", "none", "smsOTPCode"],
  } as const;
  for (const [kind, expected] of Object.entries(kinds)) {
    const props = { label: "Field", value: "", onChange: noop, kind };
    useThemeKind("ios");
    const ios = one(draw(TextField, props), "SwiftTextField");
    useThemeKind("android");
    const android = one(draw(TextField, props), "TextField");
    const keyboard = android.props.keyboardOptions as Record<string, string>;
    expect({
      kind,
      got: [
        modifierOf(ios, "keyboardType").keyboardType,
        modifierOf(ios, "textInputAutocapitalization").autocapitalization,
        keyboard.keyboardType,
        keyboard.capitalization,
        types(android).includes("semantics")
          ? modifierOf(android, "semantics").contentType
          : undefined,
      ],
    }).toEqual({ kind, got: [...expected] });
  }
});

test("the message input grows with its text from its fewest lines to its most, then scrolls, and a disabled one takes no typing", () => {
  const input = (extra: r<Record<string, unknown>>) =>
    one(
      draw(MessageInput, {
        value: "",
        onChange: noop,
        placeholder: "Message",
        ...extra,
      }),
      "TextInput",
    );
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const line = env.theme.textStyle.body.rn.lineHeight;
    const usual = styleOf(input({}));
    // The touch target's padding is around the text view, so every line the view shows is whole (AD0-52).
    const slop = input({}).props.hitSlop as { top: number; bottom: number };
    expect(
      Number(usual.minHeight) + slop.top + slop.bottom,
    ).toBeGreaterThanOrEqual(env.theme.size.hit);
    expect(usual.paddingVertical).toBe(0);
    expect(Number(usual.maxHeight) - Number(usual.minHeight)).toBe(5 * line);
    const ask = styleOf(input({ lines: { min: 2, max: 3 } }));
    expect(Number(ask.minHeight) - Number(usual.minHeight)).toBe(line);
    expect(Number(ask.maxHeight) - Number(ask.minHeight)).toBe(line);
    expect(usual.color).toBe(env.theme.color.text.primary);
    const off = input({ disabled: true, onSubmit: noop, value: "Kept" });
    expect(off.props).toMatchObject({
      multiline: true,
      editable: false,
      submitBehavior: "submit",
    });
    expect(styleOf(off).color).toBe(env.theme.color.text.disabled);
    // Disabled and empty, it says why on one truncated line at the height of one line of the field (a text view's placeholder wraps, OWN-6).
    const none = draw(MessageInput, {
      value: "",
      onChange: noop,
      placeholder: "Sending is not available here",
      disabled: true,
    });
    expect(nodes(none, "TextInput")).toHaveLength(0);
    expect(
      nodes(none, "Text").find((node) => text(node).includes("not available"))
        ?.props.numberOfLines,
    ).toBe(1);
  }
});

test("the message input is as tall as the lines its text needs, however the text came: typed, or set before the field was laid out (a draft, a suggestion put in as the screen opens), up to its most (OWN-2)", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const line = env.theme.textStyle.body.rn.lineHeight;
    const shown = mount(MessageInput as Component, {
      value:
        "Jom makan tengah hari lepas mesyuarat esok? Boleh kita pergi bersama",
      onChange: noop,
      placeholder: "Message",
    });
    shown.flush();
    // Its room is read from its own layout; then a hidden copy of the words, at the field's text width, says how many lines they come to.
    const room = nodes(shown.tree, "View").find(
      (node) => typeof node.props.onLayout === "function",
    );
    (room?.props.onLayout as (event: unknown) => void)({
      nativeEvent: { layout: { width: 300 } },
    });
    shown.flush();
    const copy = nodes(shown.tree, "Text").find(
      (node) => node.props.onTextLayout !== undefined,
    );
    expect(copy).toBeDefined();
    expect(styleOf(copy!).opacity).toBe(0);
    (copy!.props.onTextLayout as (event: unknown) => void)({
      nativeEvent: { lines: [{}, {}, {}] },
    });
    shown.flush();
    // iOS: exactly the lines read. Android: at least the lines read, and as tall as its own text needs above that (no fixed height), so a count read a line short never hides the first lines (UL-71 S2).
    const tall = (node: Parameters<typeof styleOf>[0]) =>
      kind === "android" ? styleOf(node).minHeight : styleOf(node).height;
    const field = nodes(shown.tree, "TextInput")[0]!;
    expect(tall(field)).toBe(3 * line);
    if (kind === "android") expect(styleOf(field).height).toBeUndefined();
    // Past its most it scrolls; an empty field is its fewest again.
    (copy!.props.onTextLayout as (event: unknown) => void)({
      nativeEvent: { lines: Array.from({ length: 9 }, () => ({})) },
    });
    shown.flush();
    expect(tall(nodes(shown.tree, "TextInput")[0]!)).toBe(6 * line);
    expect(styleOf(nodes(shown.tree, "TextInput")[0]!).maxHeight).toBe(
      6 * line,
    );
    shown.update({ value: "", onChange: noop, placeholder: "Message" });
    shown.flush();
    expect(tall(nodes(shown.tree, "TextInput")[0]!)).toBe(line);
    shown.unmount();
  }
});

test("told its lines, the message input says each change of them and is drawn its most lines tall, so a new line is already there when its parent makes room for it (C150)", () => {
  useThemeKind("ios");
  const line = env.theme.textStyle.body.rn.lineHeight;
  const told: number[] = [];
  const shown = mount(MessageInput as Component, {
    value:
      "Jom makan tengah hari lepas mesyuarat esok? Boleh kita pergi bersama",
    onChange: noop,
    placeholder: "Message",
    onLines: (lines: number) => told.push(lines),
  });
  shown.flush();
  const read = (count: number) => {
    const copy = nodes(shown.tree, "Text").find(
      (node) => node.props.onTextLayout !== undefined,
    );
    (copy?.props.onTextLayout as (event: unknown) => void)({
      nativeEvent: { lines: Array.from({ length: count }, () => ({})) },
    });
    shown.flush();
  };
  const room = nodes(shown.tree, "View").find(
    (node) => typeof node.props.onLayout === "function",
  );
  (room?.props.onLayout as (event: unknown) => void)({
    nativeEvent: { layout: { width: 300 } },
  });
  shown.flush();
  read(2);
  expect(told.at(-1)).toBe(2);
  // The text view keeps its most lines whatever it holds; what shows is the parent's clip.
  expect(styleOf(nodes(shown.tree, "TextInput")[0]!).height).toBe(6 * line);
  read(3);
  expect(told.at(-1)).toBe(3);
  expect(styleOf(nodes(shown.tree, "TextInput")[0]!).height).toBe(6 * line);
  // Said once per change, never once per render.
  const count = told.length;
  shown.flush();
  expect(told).toHaveLength(count);
  shown.update({
    value: "",
    onChange: noop,
    placeholder: "Message",
    onLines: (lines: number) => told.push(lines),
  });
  shown.flush();
  expect(told.at(-1)).toBe(1);
  shown.unmount();
});

test("on Android a line of the message input is the line height at the text size the system's curve draws, so the view is whole lines tall at the largest text (AD3-10)", () => {
  useThemeKind("android");
  const body = env.theme.textStyle.body.rn;
  const heightOf = (fontScale: number) => {
    env.window.fontScale = fontScale;
    const input = one(
      draw(MessageInput, { value: "", onChange: noop, placeholder: "Message" }),
      "TextInput",
    );
    return Number(styleOf(input).minHeight);
  };
  expect(heightOf(1)).toBe(body.lineHeight);
  // At 1.3 the 24 sp line is 26.4 dp on Android's curve (not 24 times 1.3), and a line takes a whole pixel (one per dp here).
  expect(heightOf(1.3)).toBe(27);
  expect(heightOf(1.3)).toBeLessThan(body.lineHeight * 1.3);
  env.window.fontScale = 1;
});

const ADDRESSES = {
  label: "Email",
  kind: "email",
  value: "",
  onChange: noop,
  addLabel: "Add address",
  onAdd: noop,
  entries: [
    { key: "a", label: "aisha@example.com" },
    { key: "b", label: "ben@example.com" },
  ],
  onRemove: noop,
};

test("an address field's list is joined to it: one section holds the field and every address, each removable, on both platforms", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const removed: string[] = [];
    const section = draw(FormSection, {
      title: "Invite by email",
      fields: true,
      children: [
        createElement(AddressField, {
          ...ADDRESSES,
          key: "field",
          onRemove: (key: string) => removed.push(key),
        }),
      ],
    });
    const field = kind === "ios" ? "SwiftTextField" : "TextField";
    expect(nodes(section, field)).toHaveLength(1);
    // The field comes first, the addresses right under it, in one group.
    const order = text(section);
    expect(order.indexOf("Email")).toBeLessThan(
      order.indexOf("aisha@example.com"),
    );
    expect(order.indexOf("aisha@example.com")).toBeLessThan(
      order.indexOf("ben@example.com"),
    );
    if (kind === "ios") expect(nodes(section, "Section")).toHaveLength(1);
    press(pressable(section, "Remove ben@example.com"));
    expect(removed).toEqual(["b"]);
  }
});

test("an address field adds with its action or the return key, and its action waits for something typed", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const added: string[] = [];
    const props = { ...ADDRESSES, onAdd: () => added.push("add") };
    const empty = pressable(draw(AddressField, props), "Add address");
    const typed = draw(AddressField, { ...props, value: "c@example.com" });
    const add = pressable(typed, "Add address");
    expect(empty.props.disabled).toBe(true);
    expect(add.props.disabled).toBe(false);
    if (kind === "ios") {
      const field = one(typed, "SwiftTextField");
      (modifierOf(field, "onSubmit").eventListener as () => void)();
    } else {
      const field = one(typed, "TextField");
      (field.props.keyboardActions as { onDone: () => void }).onDone();
    }
    press(add);
    expect(added).toEqual(["add", "add"]);
  }
});

test("an address field that is sending an add waits: its action takes no press and the return key adds nothing", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const added: string[] = [];
    const sending = draw(AddressField, {
      ...ADDRESSES,
      value: "c@example.com",
      onAdd: () => added.push("add"),
      busy: true,
    });
    expect(pressable(sending, "Add address").props.disabled).toBe(true);
    // The return key only closes the keyboard.
    if (kind === "ios")
      (
        modifiersOf(one(sending, "SwiftTextField")).find(
          (modifier) => modifier.$type === "onSubmit",
        )?.eventListener as (() => void) | undefined
      )?.();
    else
      (
        one(sending, "TextField").props.keyboardActions as
          { onDone?: () => void } | undefined
      )?.onDone?.();
    expect(added).toEqual([]);
  }
});

type PickRequest = {
  title: string;
  choices: readonly { key: string; title: string; value?: string }[];
  selected?: string;
  placeholder: string;
  settle: (key: string | null) => void;
};
const { pickerSlot } = (await kitModule("patterns/pickers.ts")) as {
  pickerSlot: {
    subscribe: (
      listener: (request: r<PickRequest> | null) => void,
    ) => () => void;
  };
};

test("a phone number is one joined field (AD0-42): the country's flag and code with the picker's mark, then the number; the country picker (asked beside the form) changes the country and keeps the number", async () => {
  const countries = [
    { code: "MY", name: "Malaysia", dial: "+60" },
    { code: "SG", name: "Singapore", dial: "+65" },
  ];
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const changes: unknown[] = [];
    const tree = draw(PhoneNumberField, {
      label: "Phone number",
      value: { country: "MY", number: "123" },
      onChange: (value: unknown) => changes.push(value),
      countries,
    });
    // The code is shown once, with the country's flag, at the field's start.
    expect(text(tree)).toContain("🇲🇾 +60");
    expect(text(tree).split("+60")).toHaveLength(2);
    if (kind === "ios") {
      // The country leads the row, as on Android, and the label is the field's placeholder: no label row (AD1-5).
      expect(nodes(tree, "LabeledContent")).toEqual([]);
      expect(text(tree).indexOf("🇲🇾 +60")).toBe(0);
      expect(one(tree, "SwiftTextField").props.placeholder).toBe(
        "Phone number",
      );
      call(one(tree, "SwiftTextField"), "onTextChange", "1234");
    } else {
      expect(text(one(tree, "TextField.LeadingIcon"))).toBe("🇲🇾 +60");
      call(one(tree, "TextField"), "onValueChange", "1234");
    }
    expect(changes).toEqual([{ country: "MY", number: "1234" }]);
    // The field is one row: the sheet is drawn by the host beside the form.
    expect(nodes(tree, "FlashList")).toEqual([]);
    expect(nodes(tree, "ListItem")).toEqual([]);
    const shown: (r<PickRequest> | null)[] = [];
    const stop = pickerSlot.subscribe((request) => shown.push(request));
    // iOS: the country is a plain SwiftUI button; Android: a text button in the field's leading slot.
    if (kind === "ios") press(labelled(tree, "Country, Malaysia +60"));
    else call(one(one(tree, "TextField.LeadingIcon"), "TextButton"), "onClick");
    const request = shown.at(-1);
    expect(request?.title).toBe("Country");
    expect(request?.selected).toBe("MY");
    expect(request?.placeholder).toBe("Search countries");
    expect(request?.choices).toEqual([
      { key: "MY", title: "Malaysia", value: "+60" },
      { key: "SG", title: "Singapore", value: "+65" },
    ]);
    request?.settle("SG");
    await Promise.resolve();
    await Promise.resolve();
    stop();
    expect(changes.at(-1)).toEqual({ country: "SG", number: "123" });
  }
});

test("a field the app writes to shows the app's value, and the field's own echo is never written back", () => {
  useThemeKind("android");
  nativeTexts.length = 0;
  const writes = () => nativeTexts.flatMap((state) => state.writes);
  const shown = mount(TextField, { label: "Name", value: "", onChange: noop });
  call(one(shown.tree, "TextField"), "onValueChange", "Ai");
  shown.update({ label: "Name", value: "Ai", onChange: noop });
  shown.flush();
  expect(writes()).toEqual([]);
  shown.update({ label: "Name", value: "", onChange: noop });
  shown.flush();
  expect(writes()).toEqual([""]);
});
