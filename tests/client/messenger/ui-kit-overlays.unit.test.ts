import { expect, test } from "bun:test";
import {
  dialogsOf,
  mount,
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
