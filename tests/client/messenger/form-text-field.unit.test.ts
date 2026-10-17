import { expect, test } from "bun:test";
import "./ui.support";
import { nativeTexts } from "./ui-native.support";
import { feature } from "./chats.support";
import { COUNTRIES } from "../../../packages/client/messenger/src/features/connections/countries";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  createElement,
  draw,
  env,
  everyNode,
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

const FormTextField = await feature(
  "groups/components/form/FormTextField.tsx",
  "FormTextField",
);

const CountryDropdown = await feature(
  "connections/components/CountryDropdown.tsx",
  "CountryDropdown",
);
const FormSection = await feature(
  "groups/components/form/FormSection.tsx",
  "FormSection",
);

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
  const tree = draw(FormTextField, PHONE);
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
    one(draw(FormTextField, NAME), "SwiftTextField").props.placeholder,
  ).toBeUndefined();
});

test("the phone number asks iOS for the phone keyboard, no capitals and the telephone autofill; the name for capitals on words and the name autofill", () => {
  useThemeKind("ios");
  const phone = one(draw(FormTextField, PHONE), "SwiftTextField");
  expect(modifierOf(phone, "keyboardType").keyboardType).toBe("phone-pad");
  expect(modifierOf(phone, "textContentType").textContentType).toBe(
    "telephoneNumber",
  );
  expect(
    modifierOf(phone, "textInputAutocapitalization").autocapitalization,
  ).toBe("never");
  const name = one(draw(FormTextField, NAME), "SwiftTextField");
  expect(modifierOf(name, "keyboardType").keyboardType).toBe("default");
  expect(modifierOf(name, "textContentType").textContentType).toBe("name");
  expect(
    modifierOf(name, "textInputAutocapitalization").autocapitalization,
  ).toBe("words");
});

test("on iOS the return key finishes the field only when the screen can go on, and a disabled field takes no typing", () => {
  useThemeKind("ios");
  const submitted: string[] = [];
  const plain = one(draw(FormTextField, NAME), "SwiftTextField");
  expect(types(plain)).not.toContain("onSubmit");
  expect(modifierOf(plain, "submitLabel").submitLabel).toBe("done");
  const ready = one(
    draw(FormTextField, { ...NAME, onSubmit: () => submitted.push("go") }),
    "SwiftTextField",
  );
  (modifierOf(ready, "onSubmit").eventListener as () => void)();
  expect(submitted).toEqual(["go"]);
  expect(modifierOf(plain, "disabled").disabled).toBe(false);
  const off = one(
    draw(FormTextField, { ...NAME, disabled: true }),
    "SwiftTextField",
  );
  expect(modifierOf(off, "disabled").disabled).toBe(true);
});

test("on iOS a line under the field says what went wrong, in red, or what to do, in the quiet colour", () => {
  useThemeKind("ios");
  const note = (error: boolean) => {
    const tree = draw(FormTextField, {
      ...NAME,
      supporting: "That name could not be saved.",
      error,
    });
    const line = nodes(tree, "SwiftText").find(
      (node) => text(node) === "That name could not be saved.",
    );
    return modifierOf(line!, "foregroundStyle").style;
  };
  expect(note(true)).toBe(env.theme.tokens.destructive);
  expect(note(false)).toBe(env.theme.tokens.mutedForeground);
  expect(nodes(draw(FormTextField, NAME), "SwiftText")).toHaveLength(0);
});

test("on iOS VoiceOver reads what is wrong with the field as its hint, only while the field is in error", () => {
  useThemeKind("ios");
  const field = (extra: r<Record<string, unknown>>) =>
    one(
      draw(FormTextField, {
        ...NAME,
        supporting: "That name could not be saved.",
        ...extra,
      }),
      "SwiftTextField",
    );
  expect(modifierOf(field({ error: true }), "accessibilityHint").hint).toBe(
    "That name could not be saved.",
  );
  expect(types(field({ error: false }))).not.toContain("accessibilityHint");
  expect(types(field({}))).not.toContain("accessibilityHint");
  expect(
    types(one(draw(FormTextField, { ...NAME, error: true }), "SwiftTextField")),
  ).not.toContain("accessibilityHint");
});

const writes = () => nativeTexts.flatMap((state) => state.writes);

test("typing is reported as it is typed, and the app's own echo of it is never written back, however late or few the echoes come", () => {
  useThemeKind("ios");
  nativeTexts.length = 0;
  const typed: string[] = [];
  const shown = mount(FormTextField, {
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

test("a value the field did not report is written to it: a name restored after the app was killed", () => {
  useThemeKind("ios");
  const shown = mount(FormTextField, { ...NAME, value: "" });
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
  const shown = mount(FormTextField, { ...NAME, value: "" });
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
  const tree = draw(FormTextField, {
    ...NAME,
    placeholder: "Your name",
    supporting: "That name could not be saved.",
    error: true,
  });
  const field = one(tree, "OutlinedTextField");
  expect(field.props).toMatchObject({
    singleLine: true,
    enabled: true,
    isError: true,
  });
  expect(text(one(tree, "OutlinedTextField.Label"))).toBe("Name");
  expect(text(one(tree, "OutlinedTextField.Placeholder"))).toBe("Your name");
  const supporting = one(tree, "OutlinedTextField.SupportingText");
  expect(text(supporting)).toBe("That name could not be saved.");
  expect(nodes(supporting, "ComposeText")[0]?.props.color).toBe(
    env.theme.tokens.destructive,
  );
  // The field is outlined on the page and fills nothing, and the error colours the label and the line.
  expect(field.props.colors).toMatchObject({
    focusedContainerColor: "transparent",
    errorLabelColor: env.theme.tokens.destructive,
    errorIndicatorColor: env.theme.tokens.destructive,
  });
  const quiet = draw(FormTextField, NAME);
  expect(one(quiet, "OutlinedTextField").props.isError).toBe(false);
  expect(nodes(quiet, "OutlinedTextField.SupportingText")).toHaveLength(0);
  expect(nodes(quiet, "OutlinedTextField.Placeholder")).toHaveLength(0);
});

test("on Android the phone number asks for the phone keyboard and the national-number autofill, the name for capitals on words and the name autofill", () => {
  useThemeKind("android");
  const phone = one(draw(FormTextField, PHONE), "OutlinedTextField");
  expect(phone.props).toMatchObject({
    maxLength: 20,
    keyboardOptions: {
      capitalization: "none",
      keyboardType: "phone",
      imeAction: "done",
    },
  });
  expect(modifierOf(phone, "semantics").contentType).toBe("tel-national");
  const name = one(draw(FormTextField, NAME), "OutlinedTextField");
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
    draw(FormTextField, {
      ...NAME,
      onChange: (value: string) => events.push(`typed ${value}`),
      onSubmit: () => events.push("done"),
    }),
    "OutlinedTextField",
  );
  call(field, "onValueChange", "Aisha");
  (field.props.keyboardActions as { onDone: () => void }).onDone();
  expect(events).toEqual(["typed Aisha", "done"]);
  // Without a handler the platform's own Done closes the keyboard, so none is given.
  const idle = one(draw(FormTextField, NAME), "OutlinedTextField");
  expect(idle.props.keyboardActions).toBeUndefined();
  expect(
    one(draw(FormTextField, { ...NAME, disabled: true }), "OutlinedTextField")
      .props.enabled,
  ).toBe(false);
});

test("a section of fields draws no card on Android, where the outlined fields sit on the page, and keeps its title and footer; iOS draws its own section either way", () => {
  const section = (extra: r<Record<string, unknown>>) =>
    draw(FormSection, {
      title: "Your WhatsApp number",
      footer: "We never message your contacts.",
      children: [
        createElement(FormTextField, { ...NAME, key: "a" }),
        createElement(FormTextField, { ...PHONE, key: "b" }),
      ],
      ...extra,
    });
  const carded = (tree: unknown) =>
    everyNode(tree).filter((node) =>
      types(node).some((type) => type === "clip" || type === "background"),
    );
  useThemeKind("android");
  const flat = section({ fields: true });
  expect(carded(flat)).toEqual([]);
  expect(nodes(flat, "OutlinedTextField")).toHaveLength(2);
  expect(text(flat)).toContain("Your WhatsApp number");
  expect(text(flat)).toContain("We never message your contacts.");
  // Rows of a section that is not of fields are segments of a card.
  expect(carded(section({}))).toHaveLength(2);
  useThemeKind("ios");
  const ios = section({ fields: true });
  expect(nodes(ios, "Section")).toHaveLength(1);
  expect(nodes(ios, "Section")[0]?.props.title).toBe("Your WhatsApp number");
});

test("on Android the country code is a read-only outlined field with the dropdown arrow at its end, which shows the country chosen and takes the choice", async () => {
  useThemeKind("android");
  env.system.os = "android";
  env.native.drawn.length = 0;
  const chosen: unknown[] = [];
  const malaysia = { region: "MY", name: "Malaysia", dial: "60" };
  try {
    const shown = mount(CountryDropdown, {
      selected: malaysia,
      onSelect: (country: unknown) => chosen.push(country),
    });
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    shown.flush();
    const field = one(shown.tree, "OutlinedTextField");
    expect(field.props).toMatchObject({ readOnly: true, singleLine: true });
    expect((field.props.value as { state: string }).state).toBe("Malaysia +60");
    expect(text(one(shown.tree, "OutlinedTextField.Label"))).toBe(
      "Country code",
    );
    // The arrow is the table's Down, drawn for Compose, in the quiet colour.
    expect(env.native.drawn.map((drawn) => drawn.symbol)).toEqual([
      ICONS.down.android,
    ]);
    expect(
      nodes(one(shown.tree, "OutlinedTextField.TrailingIcon"), "ComposeIcon"),
    ).toHaveLength(1);
    // The menu lists the countries, and choosing one closes it and reports it.
    const items = nodes(shown.tree, "DropdownMenuItem");
    expect(items).toHaveLength(COUNTRIES.length);
    call(items[2]!, "onClick");
    expect(chosen).toEqual([COUNTRIES[2]]);
    shown.unmount();
  } finally {
    env.system.os = "ios";
  }
});
