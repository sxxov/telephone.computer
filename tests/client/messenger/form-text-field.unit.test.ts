import { expect, test } from "bun:test";
import "./ui.support";
import { nativeTexts } from "./ui-native.support";
import { feature } from "./chats.support";
import {
  draw,
  env,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The native text fields of the first run's name and phone number (C132,
// NU-19): SwiftUI's `TextField` in a form row on iOS, Material 3's `TextField`
// with its label, supporting text and error state on Android. Each keeps the
// field's kind (keyboard, capitals, autofill hint) and reports what is typed.

const FormTextField = await feature(
  "groups/components/form/FormTextField.tsx",
  "FormTextField",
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

test("on iOS the field is SwiftUI's text field after its label, and the field alone names itself for VoiceOver", () => {
  useThemeKind("ios");
  const tree = draw(FormTextField, PHONE);
  const field = one(tree, "SwiftTextField");
  expect(field.props).toMatchObject({
    placeholder: "12-345 6789",
    maxLength: 20,
  });
  expect(modifierOf(field, "accessibilityLabel").label).toBe("Phone number");
  // The visible label is not read a second time.
  const label = nodes(tree, "SwiftText").find(
    (node) => text(node) === "Phone number",
  );
  expect(modifierOf(label!, "accessibilityHidden").hidden).toBe(true);
  expect(modifierOf(field, "multilineTextAlignment").alignment).toBe(
    "trailing",
  );
  // Without a placeholder the label is the placeholder.
  expect(
    one(draw(FormTextField, NAME), "SwiftTextField").props.placeholder,
  ).toBe("Name");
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
  expect(nodes(draw(FormTextField, NAME), "SwiftText")).toHaveLength(1);
});

test("typing is reported as it is typed, and the app's own echo of it is never written back", () => {
  useThemeKind("ios");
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
  const writes = () => nativeTexts.flatMap((state) => state.writes);
  shown.update({ ...NAME, value: "A", onChange: noop });
  shown.flush();
  shown.update({ ...NAME, value: "Ai", onChange: noop });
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

test("on Android the field is Material 3's text field with its label, placeholder and supporting text, and the error state", () => {
  useThemeKind("android");
  const tree = draw(FormTextField, {
    ...NAME,
    placeholder: "Your name",
    supporting: "That name could not be saved.",
    error: true,
  });
  const field = one(tree, "TextField");
  expect(field.props).toMatchObject({
    singleLine: true,
    enabled: true,
    isError: true,
  });
  expect(text(one(tree, "TextField.Label"))).toBe("Name");
  expect(text(one(tree, "TextField.Placeholder"))).toBe("Your name");
  const supporting = one(tree, "TextField.SupportingText");
  expect(text(supporting)).toBe("That name could not be saved.");
  expect(nodes(supporting, "ComposeText")[0]?.props.color).toBe(
    env.theme.tokens.destructive,
  );
  // The card is the surface: the field draws no container, and the error colours the label and the line.
  expect(field.props.colors).toMatchObject({
    focusedContainerColor: "transparent",
    errorLabelColor: env.theme.tokens.destructive,
    errorIndicatorColor: env.theme.tokens.destructive,
  });
  const quiet = draw(FormTextField, NAME);
  expect(one(quiet, "TextField").props.isError).toBe(false);
  expect(nodes(quiet, "TextField.SupportingText")).toHaveLength(0);
  expect(nodes(quiet, "TextField.Placeholder")).toHaveLength(0);
});

test("on Android the phone number asks for the phone keyboard and the national-number autofill, the name for capitals on words and the name autofill", () => {
  useThemeKind("android");
  const phone = one(draw(FormTextField, PHONE), "TextField");
  expect(phone.props).toMatchObject({
    maxLength: 20,
    keyboardOptions: {
      capitalization: "none",
      keyboardType: "phone",
      imeAction: "done",
    },
  });
  expect(modifierOf(phone, "semantics").contentType).toBe("tel-national");
  const name = one(draw(FormTextField, NAME), "TextField");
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
    "TextField",
  );
  call(field, "onValueChange", "Aisha");
  (field.props.keyboardActions as { onDone: () => void }).onDone();
  expect(events).toEqual(["typed Aisha", "done"]);
  // Without a handler the platform's own Done closes the keyboard, so none is given.
  const idle = one(draw(FormTextField, NAME), "TextField");
  expect(idle.props.keyboardActions).toBeUndefined();
  expect(
    one(draw(FormTextField, { ...NAME, disabled: true }), "TextField").props
      .enabled,
  ).toBe(false);
});
