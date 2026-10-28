import { expect, test } from "bun:test";
import "./ui.support";
import { nativeTexts } from "./ui-native.support";
import { nativeFont } from "../../../packages/client/messenger/src/ui/theme/typeStyles";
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

// The native text fields of the first run's name and phone number (C132,
// NU-19): SwiftUI's `TextField` in a `LabeledContent` row on iOS, Material 3's
// outlined `TextField` with its label, supporting text and error state on
// Android. Each keeps the field's kind (keyboard, capitals, autofill hint) and
// reports what is typed.

const TextField = await load("fields/TextField.tsx", "TextField");

const FormSection = await load("lists/native/SectionNative.tsx", "FormSection");

const noop = () => undefined;
const one = (tree: unknown, type: string): Node => {
  const found = nodes(tree, type);
  expect(found).toHaveLength(1);
  return found[0]!;
};
const call = (node: r<Node>, prop: string, ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => void)(...args);
const types = (node: r<Node>) =>
  modifiersOf(node).map((modifier) => modifier.$type);

const PHONE = {
  label: "Phone number",
  kind: "phone",
  placeholder: "12-345 6789",
  maxLength: 20,
  value: "",
  onChange: noop,
};
const NAME = { label: "Name", kind: "name", value: "A", onChange: noop };

test("on iOS the field is SwiftUI's text field in a labelled row, which the system reads as the label with the field", () => {
  useThemeKind("ios");
  const tree = draw(TextField, PHONE);
  const row = one(tree, "LabeledContent");
  expect(row.props.label).toBe("Phone number");
  const field = one(row, "SwiftTextField");
  expect(field.props).toMatchObject({
    placeholder: "12-345 6789",
    maxLength: 20,
  });
  // The row names the field, so the field carries no label or alignment of its own.
  expect(types(field)).not.toContain("accessibilityLabel");
  expect(types(field)).not.toContain("multilineTextAlignment");
  // The label is the row's, not a second text beside the field.
  expect(nodes(tree, "SwiftText")).toHaveLength(0);
  // No placeholder is made up: the label is already beside the field.
  expect(
    one(draw(TextField, NAME), "SwiftTextField").props.placeholder,
  ).toBeUndefined();
});

test("the phone number asks iOS for the phone keyboard, no capitals and the telephone autofill; the name for capitals on words and the name autofill", () => {
  useThemeKind("ios");
  const phone = one(draw(TextField, PHONE), "SwiftTextField");
  expect(modifierOf(phone, "keyboardType").keyboardType).toBe("phone-pad");
  expect(modifierOf(phone, "textContentType").textContentType).toBe(
    "telephoneNumber",
  );
  expect(
    modifierOf(phone, "textInputAutocapitalization").autocapitalization,
  ).toBe("never");
  const name = one(draw(TextField, NAME), "SwiftTextField");
  expect(modifierOf(name, "keyboardType").keyboardType).toBe("default");
  expect(modifierOf(name, "textContentType").textContentType).toBe("name");
  expect(
    modifierOf(name, "textInputAutocapitalization").autocapitalization,
  ).toBe("words");
});

test("on iOS the return key finishes the field only when the screen can go on, and a disabled field takes no typing", () => {
  useThemeKind("ios");
  const submitted: string[] = [];
  const plain = one(draw(TextField, NAME), "SwiftTextField");
  // The submit modifier is always there, so the field is the same SwiftUI view whether or not the screen can go
  // on (one added later drew a new field and dropped the keyboard, DR-09); with nothing to go on to, it does nothing.
  expect(types(plain)).toContain("onSubmit");
  (modifierOf(plain, "onSubmit").eventListener as () => void)();
  expect(submitted).toEqual([]);
  expect(modifierOf(plain, "submitLabel").submitLabel).toBe("done");
  // The field is found by its label: a tap on the row's label text does not focus it.
  expect(modifierOf(plain, "accessibilityIdentifier").identifier).toBe(
    NAME.label,
  );
  const ready = one(
    draw(TextField, { ...NAME, onSubmit: () => submitted.push("go") }),
    "SwiftTextField",
  );
  (modifierOf(ready, "onSubmit").eventListener as () => void)();
  expect(submitted).toEqual(["go"]);
  expect(modifierOf(plain, "disabled").disabled).toBe(false);
  const off = one(
    draw(TextField, { ...NAME, disabled: true }),
    "SwiftTextField",
  );
  expect(modifierOf(off, "disabled").disabled).toBe(true);
});

test("on iOS a line under the field says what went wrong, in red, or what to do, in the quiet colour", () => {
  useThemeKind("ios");
  const note = (error: boolean) => {
    const words = "That name could not be saved.";
    const tree = draw(TextField, {
      ...NAME,
      ...(error ? { error: words } : { supporting: words }),
    });
    const line = nodes(tree, "SwiftText").find(
      (node) => text(node) === "That name could not be saved.",
    );
    return modifierOf(line!, "foregroundStyle").style;
  };
  expect(note(true)).toBe(env.theme.color.status.destructive);
  expect(note(false)).toBe(env.theme.color.text.secondary);
  expect(nodes(draw(TextField, NAME), "SwiftText")).toHaveLength(0);
});

test("on iOS VoiceOver reads what is wrong with the field as its hint, only while the field is in error", () => {
  useThemeKind("ios");
  const field = (extra: r<Record<string, unknown>>) =>
    one(draw(TextField, { ...NAME, ...extra }), "SwiftTextField");
  const words = "That name could not be saved.";
  expect(modifierOf(field({ error: words }), "accessibilityHint").hint).toBe(
    words,
  );
  expect(types(field({ supporting: words }))).not.toContain(
    "accessibilityHint",
  );
  expect(types(field({}))).not.toContain("accessibilityHint");
});

const writes = () => nativeTexts.flatMap((state) => state.writes);

test("typing is reported as it is typed, and the app's own echo of it is never written back, however late or few the echoes come", () => {
  useThemeKind("ios");
  nativeTexts.length = 0;
  const typed: string[] = [];
  const shown = mount(TextField, {
    ...NAME,
    value: "",
    onChange: (value: string) => typed.push(value),
  });
  shown.flush();
  const field = () => one(shown.tree, "SwiftTextField");
  // Two characters arrive before the app echoes the first.
  call(field(), "onTextChange", "A");
  call(field(), "onTextChange", "Ai");
  expect(typed).toEqual(["A", "Ai"]);
  shown.update({ ...NAME, value: "A", onChange: noop });
  shown.flush();
  shown.update({ ...NAME, value: "Ai", onChange: noop });
  shown.flush();
  // A render that skipped the first echo takes both off the queue.
  call(field(), "onTextChange", "Ais");
  call(field(), "onTextChange", "Aish");
  shown.update({ ...NAME, value: "Aish", onChange: noop });
  shown.flush();
  expect(writes()).toEqual([]);
});

test("on Android letters typed faster than the app echoes them are all kept: no echo is written to the field, however late, and the app's own value between letters is", () => {
  useThemeKind("android");
  nativeTexts.length = 0;
  const typed: string[] = [];
  const props = { ...NAME, value: "", onChange: (v: string) => typed.push(v) };
  const shown = mount(TextField, props);
  shown.flush();
  // The field keeps its own text and reports each letter; the app echoes what it heard `back` reports ago.
  let inField = "";
  const type = (letters: string) => {
    for (const letter of letters) {
      inField += letter;
      call(one(shown.tree, "TextField"), "onValueChange", inField);
    }
  };
  const render = (value: string) => {
    shown.update({ ...props, value });
    shown.flush();
  };
  const echo = (back = 0) => render(typed.at(-1 - back) ?? "");
  type("ly");
  echo(1);
  type("c");
  echo(1);
  echo();
  type("h");
  // The app empties the field between two letters: that is written, and typing goes on from it.
  render("");
  expect(writes()).toEqual([""]);
  inField = "";
  type("lyc");
  echo(2);
  type("hee");
  echo(1);
  echo();
  expect(writes()).toEqual([""]);
  expect(typed.at(-1)).toBe("lychee");
});

test("a value the field did not report is written to it: a name restored after the app was killed", () => {
  useThemeKind("ios");
  const shown = mount(TextField, { ...NAME, value: "" });
  shown.flush();
  nativeTexts.length = 0;
  shown.update({ ...NAME, value: "Aisha" });
  shown.flush();
  expect(nativeTexts.at(-1)?.writes).toEqual(["Aisha"]);
  expect(nativeTexts.at(-1)?.state).toBe("Aisha");
});

test("a reset to an empty field or to an earlier text is written, however the field got there", () => {
  useThemeKind("ios");
  nativeTexts.length = 0;
  const shown = mount(TextField, { ...NAME, value: "" });
  shown.flush();
  const type = (value: string) => {
    call(one(shown.tree, "SwiftTextField"), "onTextChange", value);
    shown.update({ ...NAME, value });
    shown.flush();
  };
  type("A");
  type("Ai");
  expect(writes()).toEqual([]);
  // The app empties the field: "" was typed first, but the echo of it is long gone.
  shown.update({ ...NAME, value: "" });
  shown.flush();
  expect(writes()).toEqual([""]);
  // The person types again, and the app resets the field to what it was before.
  type("A");
  expect(writes()).toEqual([""]);
  type("Ai");
  shown.update({ ...NAME, value: "A" });
  shown.flush();
  expect(writes()).toEqual(["", "A"]);
  // The same text again is no change.
  shown.update({ ...NAME, value: "A" });
  shown.flush();
  expect(writes()).toEqual(["", "A"]);
});

test("on Android the field is Material 3's outlined text field with its label, placeholder and supporting text, and the error state", () => {
  useThemeKind("android");
  const tree = draw(TextField, {
    ...NAME,
    placeholder: "Your name",
    error: "That name could not be saved.",
  });
  const field = one(tree, "TextField");
  expect(field.props).toMatchObject({
    singleLine: true,
    enabled: true,
    isError: true,
  });
  expect(text(one(tree, "TextField.Label"))).toBe("Name");
  expect(text(one(tree, "TextField.Placeholder"))).toBe("Your name");
  // The placeholder is set in the row title's style, as the value is (UL-73-SPACE-4 New 4).
  expect(
    nodes(one(tree, "TextField.Placeholder"), "ComposeText")[0]?.props.style,
  ).toEqual(nativeFont("rowTitle", "android"));
  const supporting = one(tree, "TextField.SupportingText");
  expect(text(supporting)).toBe("That name could not be saved.");
  expect(nodes(supporting, "ComposeText")[0]?.props.color).toBe(
    env.theme.color.status.destructive,
  );
  // The field is outlined on the page and fills nothing, and the error colours the label and the line.
  expect(field.props.colors).toMatchObject({
    focusedContainerColor: "transparent",
    errorLabelColor: env.theme.color.status.destructive,
    errorIndicatorColor: env.theme.color.status.destructive,
  });
  const quiet = draw(TextField, NAME);
  expect(one(quiet, "TextField").props.isError).toBe(false);
  expect(nodes(quiet, "TextField.SupportingText")).toHaveLength(0);
  expect(nodes(quiet, "TextField.Placeholder")).toHaveLength(0);
});

test("on Android the phone number asks for the phone keyboard and the national-number autofill, the name for capitals on words and the name autofill", () => {
  useThemeKind("android");
  const phone = one(draw(TextField, PHONE), "TextField");
  expect(phone.props).toMatchObject({
    maxLength: 20,
    keyboardOptions: {
      capitalization: "none",
      keyboardType: "phone",
      imeAction: "done",
    },
  });
  expect(modifierOf(phone, "semantics").contentType).toBe("tel-national");
  const name = one(draw(TextField, NAME), "TextField");
  expect(name.props.keyboardOptions).toMatchObject({
    capitalization: "words",
    keyboardType: "text",
  });
  expect(modifierOf(name, "semantics").contentType).toBe("name");
  expect(types(name)).toContain("fillMaxWidth");
});

test("on Android the keyboard's Done goes on only when the screen can, typing is reported, and a disabled field cannot be edited", () => {
  useThemeKind("android");
  const events: string[] = [];
  const field = one(
    draw(TextField, {
      ...NAME,
      onChange: (value: string) => events.push(`typed ${value}`),
      onSubmit: () => events.push("done"),
    }),
    "TextField",
  );
  call(field, "onValueChange", "Aisha");
  (field.props.keyboardActions as { onDone: () => void }).onDone();
  expect(events).toEqual(["typed Aisha", "done"]);
  // Without a handler the platform's own Done closes the keyboard, so none is given.
  const idle = one(draw(TextField, NAME), "TextField");
  expect(idle.props.keyboardActions).toBeUndefined();
  expect(
    one(draw(TextField, { ...NAME, disabled: true }), "TextField").props
      .enabled,
  ).toBe(false);
});

test("a section of fields draws each field as a filled segment of one card on Android (AD0-71), with the field's line and the footer under it; iOS draws its own section with the line as its footer (AD0-109)", () => {
  const section = (extra: r<Record<string, unknown>>) =>
    draw(FormSection, {
      title: "Your WhatsApp number",
      footer: "We never message your contacts.",
      children: [
        createElement(TextField, {
          ...NAME,
          key: "a",
          supporting: "Shown to people you invite.",
        }),
        createElement(TextField, { ...PHONE, key: "b" }),
      ],
      ...extra,
    });
  const carded = (tree: unknown) =>
    everyNode(tree).filter((node) =>
      types(node).some((type) => type === "clip" || type === "background"),
    );
  useThemeKind("android");
  const fields = section({ fields: true });
  expect(carded(fields)).toHaveLength(2);
  expect(nodes(fields, "TextField")).toHaveLength(2);
  // The group draws the field's line once, under the rows, and the field draws none of its own.
  expect(nodes(fields, "TextField.SupportingText")).toHaveLength(0);
  expect(text(fields)).toContain("Your WhatsApp number");
  expect(text(fields)).toContain("Shown to people you invite.");
  expect(text(fields)).toContain("We never message your contacts.");
  expect(text(fields).indexOf("Shown to people you invite.")).toBeLessThan(
    text(fields).indexOf("We never message your contacts."),
  );
  expect(carded(section({}))).toHaveLength(2);
  useThemeKind("ios");
  const ios = section({ fields: true });
  expect(nodes(ios, "Section")).toHaveLength(1);
  const sheet = nodes(ios, "Section")[0];
  // The title, the field's line and the note start at the capsule's text inset, not on its outer edge (C147-3 New A), and
  // the footer's bottom room keeps the next group as far away as after a bare field (New B).
  expect(sheet?.props.title).toBeUndefined();
  expect(text(sheet?.props.header)).toBe("Your WhatsApp number");
  expect(modifierOf(sheet?.props.header as Node, "padding")).toMatchObject({
    leading: 16,
    trailing: 16,
  });
  expect(text(sheet?.props.footer)).toContain("Shown to people you invite.");
  expect(text(sheet?.props.footer)).toContain(
    "We never message your contacts.",
  );
  expect(modifierOf(sheet?.props.footer as Node, "padding")).toMatchObject({
    leading: 16,
    trailing: 16,
    bottom: 16,
  });
  // A group of rows keeps the system's own title and footer.
  const rows = nodes(section({}), "Section")[0];
  expect(rows?.props.title).toBe("Your WhatsApp number");
  expect(rows?.props.header).toBeUndefined();
});

test("on iOS a field is one glass capsule: the label, the field and its action inside it, no glass of the field's own and no plate behind the capsule (C147, C147-2 inputs)", () => {
  useThemeKind("ios");
  for (const [name, props] of [
    ["a labelled field", NAME],
    [
      "a field with a joined picker",
      {
        ...PHONE,
        leadingPicker: {
          label: "+60",
          onPress: noop,
          accessibilityLabel: "Country",
        },
      },
    ],
  ] as const) {
    const tree = draw(TextField, props);
    const glass = everyNode(tree).filter((node) =>
      types(node).includes("glassEffect"),
    );
    // One surface: the capsule round the row's content, never a second one inside it.
    expect(glass, name).toHaveLength(1);
    const surface = glass[0]!;
    expect(modifierOf(surface, "glassEffect"), name).toMatchObject({
      shape: "capsule",
      glass: { variant: "regular" },
    });
    expect(nodes(surface, "SwiftTextField"), name).toHaveLength(1);
    const field = one(tree, "SwiftTextField");
    expect(types(field), name).not.toContain("glassEffect");
    expect(types(field), name).not.toContain("padding");
    // The capsule is at least a search field's height, and its words sit inside it at the form's margin.
    expect(modifierOf(surface, "frame").minHeight, name).toBeGreaterThanOrEqual(
      44,
    );
    expect(modifierOf(surface, "padding").horizontal, name).toBeGreaterThan(0);
  }
  // The label leads inside the capsule in the secondary tone.
  const labelled = one(draw(TextField, NAME), "LabeledContent");
  expect(types(labelled)).toContain("glassEffect");
  expect(types(labelled)).toContain("foregroundStyle");
});

test("on iOS a group of fields draws no row plate: the rows are clear, without separators and run to the group's margins, while a group of rows keeps its raised fill (C147)", () => {
  useThemeKind("ios");
  const section = (extra: r<Record<string, unknown>>) =>
    draw(FormSection, {
      title: "Contact",
      children: [createElement(TextField, { ...NAME, key: "a" })],
      ...extra,
    });
  const fields = one(section({ fields: true }), "Section");
  expect(modifierOf(fields, "listRowBackground").color).toBe("clear");
  expect(modifierOf(fields, "listRowSeparator").visibility).toBe("hidden");
  expect(modifierOf(fields, "listRowInsets")).toMatchObject({
    leading: 0,
    trailing: 0,
  });
  const rows = one(section({}), "Section");
  expect(modifierOf(rows, "listRowBackground").color).not.toBe("clear");
  expect(types(rows)).not.toContain("listRowSeparator");
});
