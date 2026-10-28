import { expect, test } from "bun:test";
import {
  draw,
  env,
  load,
  modifierOf,
  mount,
  nodes,
  pressable,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import { fakeTimers } from "./timers.support";

// The confirmation (C132): the system's own dialog on each platform, behind
// the props the kit always had.

const ConfirmDialog = await load(
  "overlays/native/ConfirmDialog.tsx",
  "ConfirmDialog",
);
const IosConfirm = await load(
  "overlays/native/ConfirmDialogIos.tsx",
  "IosConfirm",
);
const { DismissGuard } =
  await import("../../../packages/client/messenger/src/ui/overlays/native/confirmGuard");

const noop = () => undefined;
const call = (node: r<Node>, prop = "onPress") =>
  (node.props[prop] as () => void)();

function props(
  calls: wr<string[]>,
  extra: r<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    visible: true,
    title: "Revoke iPhone 17?",
    message: "It will be signed out of your account.",
    actions: [
      {
        label: "Revoke",
        tone: "destructive",
        onPress: () => calls.push("revoke"),
      },
    ],
    onCancel: () => calls.push("cancel"),
    ...extra,
  };
}

test("an iOS confirmation of a loss is the system alert, centred: the question, the action in red and Cancel", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(ConfirmDialog, props(calls));
  // iOS 26 draws a confirmation dialog as a popover at its one-point host, so a loss asks in the alert (DR-09).
  expect(nodes(tree, "ConfirmationDialog")).toHaveLength(0);
  const [alert] = nodes(tree, "SwiftAlert");
  expect(alert?.props).toMatchObject({
    title: "Revoke iPhone 17?",
    isPresented: true,
  });
  expect(text(nodes(tree, "SwiftAlert.Message"))).toBe(
    "It will be signed out of your account.",
  );
  // The host is a point that takes no touch: the system presents the alert over the screen.
  expect(nodes(tree, "SwiftHost")[0]?.props).toMatchObject({
    pointerEvents: "none",
    colorScheme: "light",
    style: { position: "absolute", width: 1, height: 1 },
  });
  expect(nodes(tree, "SwiftAlert.Trigger")).toHaveLength(1);
  const buttons = nodes(tree, "SwiftButton");
  expect(buttons.map((button) => button.props.label)).toEqual([
    "Revoke",
    "Cancel",
  ]);
  expect(buttons.map((button) => button.props.role)).toEqual([
    "destructive",
    "cancel",
  ]);
  call(buttons[0]!);
  call(buttons[1]!);
  expect(calls).toEqual(["revoke", "cancel"]);
});

test("an iOS confirmation with nothing lost is the system alert, shown only while it is visible", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(
    ConfirmDialog,
    props(calls, {
      visible: false,
      cancelLabel: "Keep it",
      actions: [{ label: "Join", onPress: () => calls.push("join") }],
    }),
  );
  expect(nodes(tree, "ConfirmationDialog")).toHaveLength(0);
  const [alert] = nodes(tree, "SwiftAlert");
  expect(alert?.props).toMatchObject({ isPresented: false });
  expect(
    nodes(tree, "SwiftButton").map((button) => button.props.label),
  ).toEqual(["Join", "Keep it"]);
  expect(nodes(tree, "SwiftButton")[0]?.props.role).toBeUndefined();
  expect(text(nodes(tree, "SwiftAlert.Message"))).toBe(
    "It will be signed out of your account.",
  );
  // No message, no message slot.
  const bare = draw(ConfirmDialog, props([], { message: undefined }));
  expect(nodes(bare, "SwiftAlert.Message")).toHaveLength(0);
});

test("an action that is disabled is disabled in the dialog, and a provider action is an ordinary button", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(
    ConfirmDialog,
    props(calls, {
      title: "Delete account?",
      actions: [
        {
          label: "Confirm with Apple",
          tone: "provider",
          disabled: true,
          onPress: () => calls.push("apple"),
        },
        {
          label: "Confirm with Google",
          tone: "provider",
          onPress: () => calls.push("google"),
        },
      ],
    }),
  );
  const [apple, google] = nodes(tree, "SwiftButton");
  expect(modifierOf(apple!, "disabled")).toMatchObject({ disabled: true });
  expect(modifierOf(google!, "disabled")).toMatchObject({ disabled: false });
  expect(apple?.props.role).toBeUndefined();
  // A provider's own sign-in is an ordinary button in the alert.
  expect(nodes(tree, "SwiftAlert")).toHaveLength(1);
  call(google!);
  expect(calls).toEqual(["google"]);
});

test("the alert's own closing is a cancel unless a button was chosen, and is told once", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const timers = fakeTimers();
  const shown = mount(IosConfirm, { ...props(calls), timers });
  shown.flush();
  const send = (open: boolean) =>
    (
      nodes(shown.tree, "SwiftAlert")[0]?.props.onIsPresentedChange as (
        open: boolean,
      ) => void
    )(open);
  // A tap outside: the system closes it and no button was pressed.
  send(false);
  expect(calls).toEqual([]);
  timers.advance(300);
  expect(calls).toEqual(["cancel"]);
  // A button pressed, then the closing it causes: that is not a cancel.
  shown.update(props(calls));
  shown.flush();
  call(pressable(shown.tree, "Revoke"));
  send(false);
  timers.advance(300);
  expect(calls).toEqual(["cancel", "revoke"]);
  // The closing that comes before its button's press is not a cancel either.
  call(pressable(shown.tree, "Revoke"));
  expect(calls).toEqual(["cancel", "revoke", "revoke"]);
  send(true);
  shown.unmount();
});

test("a closing that arrives before the press of the button that caused it is not a cancel", () => {
  const calls: string[] = [];
  const timers = fakeTimers();
  const guard = new DismissGuard(timers, () => calls.push("cancel"), 250);
  guard.dismissed();
  timers.advance(100);
  guard.chose();
  timers.advance(200);
  expect(calls).toEqual([]);
  // The next time the dialog is shown, a closing with no button is a cancel again.
  guard.reset();
  guard.dismissed();
  timers.advance(250);
  expect(calls).toEqual(["cancel"]);
  // A guard that is taken away reports nothing.
  guard.dismissed();
  guard.dispose();
  timers.advance(1000);
  expect(calls).toEqual(["cancel"]);
  expect(timers.pending()).toBe(0);
});

test("a confirmation that asks for text is the system alert with a text field, shown when it becomes visible", () => {
  useThemeKind("ios-glass");
  env.native.prompts.length = 0;
  const typed: string[] = [];
  const joined: string[] = [];
  const field = {
    label: "Invitation code",
    value: "",
    onChangeText: (text: string) => typed.push(text),
  };
  const base = {
    visible: false,
    title: "Join a Space",
    message: "Enter the invitation code a member sent you.",
    field,
    actions: [{ label: "Join", onPress: () => joined.push(field.value) }],
    onCancel: noop,
  };
  const shown = mount(ConfirmDialog, base);
  shown.flush();
  // Nothing is drawn in the tree, and nothing is shown while it is closed.
  expect(nodes(shown.tree, "SwiftAlert")).toHaveLength(0);
  expect(env.native.prompts).toEqual([]);
  shown.update({ ...base, visible: true });
  shown.flush();
  expect(env.native.prompts).toHaveLength(1);
  const [prompt] = env.native.prompts;
  expect(prompt).toMatchObject({
    title: "Join a Space",
    message: "Enter the invitation code a member sent you.",
    type: "plain-text",
    defaultValue: "",
  });
  expect(prompt?.buttons.map((button) => [button.text, button.style])).toEqual([
    ["Cancel", "cancel"],
    ["Join", "default"],
  ]);
  // A render that changes nothing does not show it again.
  shown.update({ ...base, visible: true });
  shown.flush();
  expect(env.native.prompts).toHaveLength(1);
});

test("a field that asks for no capitalisation gets the URL keyboard, which never capitalises, and any other field the default one", () => {
  useThemeKind("ios-glass");
  env.native.prompts.length = 0;
  const base = {
    visible: true,
    title: "Join a Space",
    actions: [{ label: "Join", onPress: noop }],
    onCancel: noop,
  };
  const field = { label: "Invitation code", value: "", onChangeText: noop };
  const code = mount(ConfirmDialog, {
    ...base,
    field: { ...field, autoCapitalize: "none" },
  });
  code.flush();
  const name = mount(ConfirmDialog, {
    ...base,
    field: { ...field, autoCapitalize: "words" },
  });
  name.flush();
  const plain = mount(ConfirmDialog, { ...base, field });
  plain.flush();
  expect(env.native.prompts.map((prompt) => prompt.keyboardType)).toEqual([
    "url",
    "default",
    "default",
  ]);
});

test("the prompt hands its text to the field, and the action runs once the screen holds that text", () => {
  useThemeKind("ios-glass");
  env.native.prompts.length = 0;
  const screen = { code: "" };
  const joined: string[] = [];
  const dialog = (visible = true) => ({
    visible,
    title: "Join a Space",
    field: {
      label: "Invitation code",
      value: screen.code,
      onChangeText: (typed: string) => {
        screen.code = typed;
      },
    },
    // The screen's action reads the code it holds when it is called.
    actions: [{ label: "Join", onPress: () => joined.push(screen.code) }],
    onCancel: noop,
  });
  const shown = mount(ConfirmDialog, dialog());
  shown.flush();
  const join = env.native.prompts[0]!.buttons[1]!;
  join.onPress?.("ABC123");
  // The text reached the screen, but the screen has not rendered with it yet: the action waits.
  expect(screen.code).toBe("ABC123");
  expect(joined).toEqual([]);
  shown.update({ ...dialog(), visible: true });
  shown.flush();
  expect(joined).toEqual(["ABC123"]);
});

test("a prompt that closed with the same text runs its action at once, and an action that is disabled shows it again", () => {
  useThemeKind("ios-glass");
  env.native.prompts.length = 0;
  const joined: string[] = [];
  const same = (disabled: boolean) => ({
    visible: true,
    title: "Join a Space",
    field: { label: "Invitation code", value: "KEEP", onChangeText: noop },
    actions: [
      { label: "Join", disabled, onPress: () => joined.push("joined") },
    ],
    onCancel: noop,
  });
  const shown = mount(ConfirmDialog, same(false));
  shown.flush();
  env.native.prompts[0]!.buttons[1]!.onPress?.("KEEP");
  expect(joined).toEqual(["joined"]);
  // The action was disabled when its button was pressed (an empty code): it does not run, the prompt returns with the text.
  const held = mount(ConfirmDialog, same(true));
  held.flush();
  env.native.prompts[1]!.buttons[1]!.onPress?.("KEEP");
  expect(joined).toEqual(["joined"]);
  expect(env.native.prompts).toHaveLength(3);
  expect(env.native.prompts[2]).toMatchObject({ defaultValue: "KEEP" });
});

test("while an action works on a dialog that is still open the prompt waits, and returns when nothing is held back", () => {
  useThemeKind("ios-glass");
  env.native.prompts.length = 0;
  const dialog = (extra: r<Record<string, unknown>>) => ({
    visible: true,
    title: "Join a Space",
    message: "Enter the invitation code a member sent you.",
    field: { label: "Invitation code", value: "CODE", onChangeText: noop },
    actions: [{ label: "Join", disabled: false, onPress: noop }],
    onCancel: noop,
    ...extra,
  });
  const shown = mount(ConfirmDialog, dialog({}));
  shown.flush();
  env.native.prompts[0]!.buttons[1]!.onPress?.("CODE");
  expect(env.native.prompts).toHaveLength(1);
  // The screen is busy: its action is disabled, so the prompt stays away.
  shown.update(
    dialog({ actions: [{ label: "Join", disabled: true, onPress: noop }] }),
  );
  shown.flush();
  expect(env.native.prompts).toHaveLength(1);
  // It failed: the reason is in the message, the action is free, and the prompt returns with the code.
  shown.update(dialog({ message: "That code did not work." }));
  shown.flush();
  expect(env.native.prompts).toHaveLength(2);
  expect(env.native.prompts[1]).toMatchObject({
    message: "That code did not work.",
    defaultValue: "CODE",
  });
  // Closed by the screen (it worked): nothing comes back.
  shown.update(dialog({ visible: false }));
  shown.flush();
  expect(env.native.prompts).toHaveLength(2);
});

test("Cancel in the prompt runs onCancel, and the prompt does not come back while the screen closes it", () => {
  useThemeKind("ios-glass");
  env.native.prompts.length = 0;
  const calls: string[] = [];
  const base = {
    visible: true,
    title: "Join a Space",
    field: { label: "Invitation code", value: "", onChangeText: noop },
    actions: [{ label: "Join", onPress: noop }],
    cancelLabel: "Not now",
    onCancel: () => calls.push("cancel"),
  };
  const shown = mount(ConfirmDialog, base);
  shown.flush();
  expect(env.native.prompts[0]?.buttons[0]?.text).toBe("Not now");
  env.native.prompts[0]!.buttons[0]!.onPress?.();
  expect(calls).toEqual(["cancel"]);
  shown.update({ ...base, visible: false });
  shown.flush();
  expect(env.native.prompts).toHaveLength(1);
  // Shown again later, it asks again.
  shown.update(base);
  shown.flush();
  expect(env.native.prompts).toHaveLength(2);
});

test("on Android a confirmation is a Material 3 alert dialog with Cancel on the dismiss side, composed only while visible", () => {
  useThemeKind("android");
  const calls: string[] = [];
  const hidden = draw(ConfirmDialog, props(calls, { visible: false }));
  expect(nodes(hidden, "AlertDialog")).toHaveLength(0);
  const tree = draw(ConfirmDialog, props(calls));
  const [dialog] = nodes(tree, "AlertDialog");
  // A dialog floats over the page and its cards: the top of the ladder, never darker than what it covers (R2-2).
  expect(dialog?.props.colors).toEqual({
    containerColor: env.theme.color.surface.floating,
    titleContentColor: "#171717",
    textContentColor: "#4A4A4A",
  });
  expect(text(nodes(tree, "AlertDialog.Title"))).toBe("Revoke iPhone 17?");
  // M3's dialog type: the headline is headlineSmall, the message bodyMedium (a bare Text would be the body style).
  const typeOf = (slot: string) =>
    (
      nodes(nodes(tree, slot), "ComposeText")[0]?.props.style as {
        typography?: string;
      }
    )?.typography;
  expect(typeOf("AlertDialog.Title")).toBe("headlineSmall");
  expect(typeOf("AlertDialog.Text")).toBe("bodyMedium");
  expect(text(nodes(tree, "AlertDialog.Text"))).toBe(
    "It will be signed out of your account.",
  );
  const confirm = nodes(nodes(tree, "AlertDialog.ConfirmButton"), "TextButton");
  const dismiss = nodes(nodes(tree, "AlertDialog.DismissButton"), "TextButton");
  expect(confirm.map((button) => text(button))).toEqual(["Revoke"]);
  expect(confirm[0]?.props.colors).toMatchObject({ contentColor: "#BA1A1A" });
  expect(text(dismiss[0])).toBe("Cancel");
  expect(dismiss[0]?.props.colors).toMatchObject({ contentColor: "#171717" });
  call(confirm[0]!, "onClick");
  call(dismiss[0]!, "onClick");
  // A tap outside the dialog and the back gesture both ask it to dismiss.
  call(dialog!, "onDismissRequest");
  expect(calls).toEqual(["revoke", "cancel", "cancel"]);
  expect(nodes(tree, "ComposeHost")[0]?.props).toMatchObject({
    colorScheme: "light",
    style: { position: "absolute", width: 1, height: 1 },
  });
});

test("an Android dialog lists several actions, disables one that is disabled, and takes a text field", () => {
  useThemeKind("android-dark");
  const typed: string[] = [];
  const tree = draw(ConfirmDialog, {
    visible: true,
    title: "Join a Space",
    message: "Enter the invitation code a member sent you.",
    field: {
      label: "Invitation code",
      value: "AB",
      autoCapitalize: "none",
      onChangeText: (value: string) => typed.push(value),
    },
    actions: [
      { label: "Join", disabled: true, onPress: noop },
      { label: "Paste", onPress: noop },
    ],
    cancelLabel: "Not now",
    onCancel: noop,
  });
  const confirm = nodes(nodes(tree, "AlertDialog.ConfirmButton"), "TextButton");
  expect(confirm.map((button) => [text(button), button.props.enabled])).toEqual(
    [
      ["Join", false],
      ["Paste", true],
    ],
  );
  expect(text(nodes(tree, "AlertDialog.DismissButton"))).toBe("Not now");
  const [field] = nodes(tree, "TextField");
  expect(field?.props).toMatchObject({
    // The field keeps its own text, starting from the one it was given.
    value: { state: "AB" },
    singleLine: true,
    keyboardOptions: { capitalization: "none", autoCorrectEnabled: false },
  });
  expect(text(nodes(tree, "TextField.Label"))).toBe("Invitation code");
  (field?.props.onValueChange as (value: string) => void)("ABC");
  expect(typed).toEqual(["ABC"]);
  // The dialog's colours follow the appearance.
  expect(nodes(tree, "AlertDialog")[0]?.props.colors).toMatchObject({
    containerColor: env.theme.color.surface.floating,
  });
  // In dark it is the reply step, a step above the sheet.
  expect(env.theme.color.surface.floating).toBe("#303030");
  expect(nodes(tree, "ComposeHost")[0]?.props.colorScheme).toBe("dark");
});
