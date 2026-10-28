import { expect, test } from "bun:test";
import {
  dialogsOf,
  draw,
  env,
  mount,
  nodes,
  pressable,
  useThemeKind,
  type Component,
} from "./ui.support";
import { folderContract, kitModule, noop, words } from "./ui-kit.support";

// RFC §7.5: Menu, ContextMenu, InfoPopover, Sheet, and the dialogs and snackbar services with their hosts.
const RFC = [
  "ContextMenu",
  "DialogHost",
  "InfoPopover",
  "InlineSnackbar",
  "Menu",
  "Sheet",
  "SnackbarHost",
];

folderContract("overlays", RFC, {
  ContextMenu: {
    props: {
      items: [{ key: "reply", label: "Reply", icon: "reply" }],
      onSelect: noop,
      children: "Message",
    },
    shows: "Message",
  },
  DialogHost: { props: {}, quiet: true },
  InfoPopover: {
    props: {
      title: "Sync",
      body: "Your phone sends new messages.",
      accessibilityLabel: "About sync",
    },
    shows: "About sync",
  },
  // The words and the action are tested below: Android's snackbar is shown through Compose's host, not drawn.
  InlineSnackbar: {
    props: { text: "Waiting for network · 1 queued" },
    quiet: true,
  },
  Menu: {
    props: {
      trigger: { kind: "icon", icon: "sort", accessibilityLabel: "Sort" },
      items: [
        { key: "new", label: "Newest", selected: true },
        { key: "old", label: "Oldest" },
      ],
      selection: "single",
      onSelect: noop,
    },
    symbols: ["sort", "check"],
  },
  Sheet: {
    props: { open: true, title: "Sources", onDismiss: noop, children: "Rows" },
    shows: "Sources",
  },
  SnackbarHost: { props: {}, quiet: true },
});

type Dialogs = {
  confirm: (options: r<Record<string, unknown>>) => Promise<boolean>;
  tell: (options: r<Record<string, unknown>>) => Promise<undefined>;
};

const overlays = await kitModule("overlays/index.ts");
const dialogs = overlays.dialogs as Dialogs;
const DialogHost = overlays.DialogHost as Component;

const press = (tree: unknown, label: string) =>
  (pressable(tree, label).props.onPress as () => void)();

test("a dialog asked through the service is drawn by the host, and its answer resolves the call", async () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const host = mount(DialogHost, {});
    host.flush();
    const answer = dialogs.confirm({
      title: "Leave Work?",
      confirmLabel: "Leave",
      tone: "destructive",
    });
    host.update({});
    expect(dialogsOf(host.tree).map((dialog) => dialog.props.title)).toEqual([
      "Leave Work?",
    ]);
    press(host.tree, "Leave");
    expect(await answer).toBe(true);
    host.update({});
    expect(dialogsOf(host.tree)).toEqual([]);
    host.unmount();
  }
});

test("a dialog that only tells something settles when the person has read it", async () => {
  useThemeKind("android");
  const host = mount(DialogHost, {});
  host.flush();
  const told = dialogs.tell({ title: "Sent", okLabel: "OK" });
  host.update({});
  expect(words(host.tree)).toContain("Sent");
  press(host.tree, "OK");
  expect(await told).toBeUndefined();
  host.unmount();
});

test("the standing notice: iOS draws its words and a native Try now; Android holds Material's snackbar open and shows it again after its action (T17, UL-75)", async () => {
  const InlineSnackbar = overlays.InlineSnackbar as Component;
  const pressed: string[] = [];
  const props = {
    text: "Waiting for network · 1 queued",
    action: {
      label: "Try now",
      accessibilityLabel: "Try sending now",
      onPress: () => pressed.push("now"),
    },
  };
  useThemeKind("ios");
  const ios = draw(InlineSnackbar, props);
  expect(words(ios)).toContain("Waiting for network · 1 queued");
  press(ios, "Try sending now");
  expect(pressed).toEqual(["now"]);

  useThemeKind("android");
  env.system.os = "android";
  const asked: unknown[] = [];
  const answers = ["actionPerformed", "dismissed"];
  const host = mount(InlineSnackbar, props);
  host.flush();
  // The host binds `showSnackbar` once Compose has composed it, and tells its first layout.
  const [compose] = nodes(host.tree, "SnackbarHost");
  (compose?.props.ref as { current: unknown }).current = {
    showSnackbar: (options: unknown) => {
      asked.push(options);
      return Promise.resolve(answers.shift() ?? "dismissed");
    },
  };
  const [layer] = nodes(host.tree, "ComposeHost");
  (layer?.props.onLayoutContent as (event: unknown) => void)({
    nativeEvent: { width: 360, height: 72 },
  });
  host.flush();
  for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
  env.system.os = "ios";
  const shown = {
    message: "Waiting for network · 1 queued",
    actionLabel: "Try now",
    duration: "indefinite",
  };
  // It never times out; the action's press was answered (the retry ran) and the wait is told again.
  expect(asked).toEqual([shown, shown]);
  expect(pressed).toEqual(["now", "now"]);
  host.unmount();
});
