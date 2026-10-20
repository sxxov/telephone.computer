import { useState } from "react";
import {
  Button,
  ContextMenu,
  DialogHost,
  dialogs,
  InfoPopover,
  Menu,
  Sheet,
  snackbar,
  SnackbarHost,
  Text,
  type ChooseOptions,
  type ConfirmOptions,
  type ContextMenuProps,
  type InfoPopoverProps,
  type MenuProps,
  type PromptOptions,
  type SheetProps,
  type TellOptions,
} from "../../index";
import { NOTHING, Note, Variant, Variants } from "../Demo";

const MENUS: readonly (MenuProps & { name: string })[] = [
  {
    name: "Actions behind a glyph, grouped, one destructive",
    trigger: { kind: "icon", icon: "more", accessibilityLabel: "More options" },
    items: [
      { key: "mute", label: "Mute", icon: "mute", group: "chat" },
      { key: "star", label: "Star", icon: "star", group: "chat" },
      {
        key: "leave",
        label: "Leave",
        icon: "exit",
        tone: "destructive",
        group: "end",
      },
    ],
    onSelect: NOTHING,
  },
  {
    name: "A single choice behind words",
    trigger: { kind: "button", label: "Sort", icon: "sort" },
    selection: "single",
    items: [
      { key: "new", label: "Newest first", selected: true },
      { key: "old", label: "Oldest first" },
    ],
    onSelect: NOTHING,
  },
];

export function MenuPage() {
  return (
    <Variants>
      {MENUS.map(({ name, ...menu }) => (
        <Variant key={name} name={name}>
          <Menu {...menu} />
        </Variant>
      ))}
    </Variants>
  );
}

const CONTEXT: Omit<ContextMenuProps, "children"> = {
  items: [
    { key: "reply", label: "Reply", icon: "reply" },
    { key: "copy", label: "Copy", icon: "copy" },
    { key: "delete", label: "Delete", icon: "trash", tone: "destructive" },
  ],
  onSelect: NOTHING,
  android: { onLongPress: NOTHING },
};

export function ContextMenuPage() {
  return (
    <Variants>
      <Note>
        Long-press the message: the menu on iOS, selection mode on Android.
      </Note>
      <ContextMenu {...CONTEXT}>
        <Text textStyle="body">See you at 8</Text>
      </ContextMenu>
    </Variants>
  );
}

const INFO: InfoPopoverProps = {
  title: "Sync",
  body: "Your phone sends new messages while the app is open.",
  accessibilityLabel: "About sync",
};

export function InfoPopoverPage() {
  return (
    <Variants>
      <Variant name="Beside a status">
        <InfoPopover {...INFO} />
      </Variant>
      <DialogHost />
    </Variants>
  );
}

export function SheetPage() {
  const [open, setOpen] = useState<"none" | "modal" | "half">("none");
  const sheet: Omit<SheetProps, "children"> = {
    open: open !== "none",
    onDismiss: () => setOpen("none"),
    title: "Sources",
    detents: open === "half" ? ["medium"] : ["medium", "large"],
    scrim: open === "half" ? "none" : "modal",
  };
  return (
    <Variants>
      <Button label="Open a sheet" onPress={() => setOpen("modal")} />
      <Button
        label="Open an undimmed half sheet"
        onPress={() => setOpen("half")}
      />
      <Sheet {...sheet}>
        <Text textStyle="body">The sheet's content.</Text>
      </Sheet>
    </Variants>
  );
}

const CONFIRM: ConfirmOptions = {
  title: "Leave Work?",
  message: "You stop seeing its shared chats.",
  confirmLabel: "Leave",
  tone: "destructive",
};
const CHOOSE: ChooseOptions = {
  title: "Delete the message?",
  choices: [
    { key: "me", label: "Delete for me" },
    { key: "all", label: "Delete for everyone", tone: "destructive" },
  ],
};
const TELL: TellOptions = { title: "Link sent", message: "Check your email." };
const PROMPT: PromptOptions = {
  title: "Rename the Space",
  field: { label: "Name", initial: "Work" },
  confirmLabel: "Rename",
};

export function DialogHostPage() {
  return (
    <Variants>
      <Note>
        The host is mounted once at the root; this page mounts its own.
      </Note>
      <Button label="Confirm" onPress={() => void dialogs.confirm(CONFIRM)} />
      <Button label="Choose" onPress={() => void dialogs.choose(CHOOSE)} />
      <Button label="Tell" onPress={() => void dialogs.tell(TELL)} />
      <Button label="Prompt" onPress={() => void dialogs.prompt(PROMPT)} />
      <DialogHost />
    </Variants>
  );
}

export function SnackbarHostPage() {
  return (
    <Variants>
      <Note>
        The host is mounted once at the root; this page mounts its own.
      </Note>
      <Button
        label="Notify"
        onPress={() => snackbar.notify("Saved to memories")}
      />
      <Button
        label="Notify with an action"
        onPress={() =>
          snackbar.notify("Memory deleted", {
            action: { label: "Undo", onPress: NOTHING },
          })
        }
      />
      <SnackbarHost />
    </Variants>
  );
}
