import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import {
  Button,
  ContextMenu,
  dialogs,
  IconButton,
  InfoPopover,
  ListSection,
  Menu,
  Row,
  Sheet,
  snackbar,
  Stack,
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
import { Cluster, NOTHING, Note, Variant, Variants } from "../Demo";

/** The query a page opens a state with (`?open=choose`), so a capture needs no tap. */
function useOpened(): string | undefined {
  return useLocalSearchParams<{ open?: string }>().open;
}

const ACTIONS: MenuProps["items"] = [
  { key: "mute", label: "Mute", icon: "mute", group: "chat" },
  { key: "star", label: "Star", icon: "star", group: "chat" },
  { key: "copy", label: "Copy link", icon: "copy", disabled: true },
  {
    key: "leave",
    label: "Leave",
    icon: "exit",
    tone: "destructive",
    group: "end",
  },
];

const SORTS: MenuProps["items"] = [
  { key: "relevance", label: "Relevance" },
  { key: "new", label: "Newest first" },
  { key: "old", label: "Oldest first" },
];

export function MenuPage() {
  const [sort, setSort] = useState("new");
  const sorts = SORTS.map((item) => ({ ...item, selected: item.key === sort }));
  return (
    <Variants>
      <Variant name="Actions behind a glyph: glyphs, groups, one disabled, one destructive">
        <Menu
          trigger={{
            kind: "icon",
            icon: "more",
            accessibilityLabel: "More options",
          }}
          items={ACTIONS}
          onSelect={NOTHING}
        />
      </Variant>
      <Variant name="A single choice behind a glyph (tap one: the check moves)">
        <Menu
          trigger={{ kind: "icon", icon: "sort", accessibilityLabel: "Sort" }}
          selection="single"
          items={sorts}
          onSelect={setSort}
        />
      </Variant>
      <Variant name="A single choice behind words">
        <Menu
          trigger={{ kind: "button", label: "Sort by", icon: "sort" }}
          selection="single"
          items={sorts}
          onSelect={setSort}
        />
      </Variant>
      <Variant name="IconButton's menu form, beside a plain icon button">
        <Cluster>
          <IconButton
            icon="kebab"
            accessibilityLabel="More actions"
            menu={{ items: ACTIONS, onSelect: NOTHING }}
          />
          <IconButton icon="add" accessibilityLabel="Add" onPress={NOTHING} />
        </Cluster>
      </Variant>
      <Note>
        Android draws a trigger with words as its glyph until the Material
        module's labelled trigger lands (UL-07b).
      </Note>
    </Variants>
  );
}

const CONTEXT: Omit<ContextMenuProps, "children"> = {
  id: "sample",
  items: [
    { key: "reply", label: "Reply", icon: "reply" },
    { key: "copy", label: "Copy", icon: "copy" },
    { key: "delete", label: "Delete", icon: "trash", tone: "destructive" },
  ],
  onSelect: NOTHING,
  android: { onLongPress: NOTHING, accessibilityLabel: "See you at 8" },
};

const REACTIONS: NonNullable<ContextMenuProps["reactions"]> = {
  label: "Reactions",
  options: [
    {
      emoji: "👍",
      label: "Thumbs up",
      accessibilityLabel: "Remove Thumbs up reaction",
      picked: true,
    },
    { emoji: "❤️", label: "Love", accessibilityLabel: "React with Love" },
    { emoji: "😂", label: "Laugh", accessibilityLabel: "React with Laugh" },
  ],
  onReact: NOTHING,
  remove: { label: "Remove Reaction", onPress: NOTHING },
};

const MEMORIES: NonNullable<ContextMenuProps["sections"]> = [
  {
    key: "memories",
    title: "Memories",
    items: [
      {
        key: "memory:1",
        label: "Ah Ma's clinic check-up is every second Saturday",
        detail: "Yours",
      },
      {
        key: "memories:all",
        label: "View all message memories…",
        icon: "forward",
      },
    ],
  },
];

export function ContextMenuPage() {
  return (
    <Variants>
      <Note>
        Long-press the message: the system menu over a shadowless preview on iOS
        (flat actions where the build has the preview module, the full SwiftUI
        menu where it does not), selection mode on Android.
      </Note>
      <Variant name="Actions">
        <ContextMenu {...CONTEXT}>
          <Text textStyle="body">See you at 8</Text>
        </ContextMenu>
      </Variant>
      <Variant name="With the reactions palette and the message's memories">
        <ContextMenu {...CONTEXT} reactions={REACTIONS} sections={MEMORIES}>
          <Text textStyle="body">See you at 8</Text>
        </ContextMenu>
      </Variant>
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
      <Variant name="Beside a status (tap the (i))">
        <Stack direction="horizontal" gap="item" align="center">
          <Text textStyle="supporting" tone="secondary">
            Synced 2 minutes ago
          </Text>
          <InfoPopover {...INFO} />
        </Stack>
      </Variant>
    </Variants>
  );
}

const SHEETS = {
  modal: { detents: ["medium", "large"] },
  large: { detents: ["large"] },
  fit: { detents: ["fit"] },
  groups: { detents: ["medium", "large"] },
} as const;

type SheetState = keyof typeof SHEETS;

const OPENERS: readonly { state: SheetState; label: string }[] = [
  { state: "modal", label: "Half and full, dimmed" },
  { state: "large", label: "Full only (a task to finish)" },
  { state: "fit", label: "As tall as its content" },
  { state: "groups", label: "Groups of rows, lighter than the sheet" },
];

const isSheet = (open: string | undefined): open is SheetState =>
  open !== undefined && open in SHEETS;

export function SheetPage() {
  const opened = useOpened();
  const [open, setOpen] = useState<SheetState | null>(
    isSheet(opened) ? opened : null,
  );
  // A deep link to the page that is already open changes its query, not the page.
  useEffect(() => {
    if (isSheet(opened)) setOpen(opened);
  }, [opened]);
  const shown = SHEETS[open ?? "modal"];
  const sheet: Omit<SheetProps, "children"> = {
    open: open !== null,
    onDismiss: () => setOpen(null),
    title: "Sources",
    detents: shown.detents,
    ...(open === "groups" ? { groups: true } : {}),
  };
  return (
    <Variants>
      <Variant name="Tap to open (deep link ?open=modal, large or fit)">
        <Stack gap="item">
          {OPENERS.map((opener) => (
            <Button
              key={opener.state}
              label={opener.label}
              onPress={() => setOpen(opener.state)}
            />
          ))}
        </Stack>
      </Variant>
      <Sheet {...sheet}>
        {open === "groups" ? (
          <ListSection footer="Each row is lighter than the sheet (§0 R-1).">
            <Row density="setting" title="Clinic visit for Ah Ma at 11" />
            <Row density="setting" title="Mei likes tea" />
          </ListSection>
        ) : (
          <>
            <Text textStyle="body" tone="secondary">
              The memories this reply draws on, newest first.
            </Text>
            <Button label="Done" onPress={() => setOpen(null)} />
          </>
        )}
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

const ASK = {
  confirm: () => void dialogs.confirm(CONFIRM),
  choose: () => void dialogs.choose(CHOOSE),
  tell: () => void dialogs.tell(TELL),
  prompt: () => void dialogs.prompt(PROMPT),
} as const;

const isAsk = (open: string | undefined): open is keyof typeof ASK =>
  open !== undefined && open in ASK;

export function DialogHostPage() {
  const opened = useOpened();
  useEffect(() => {
    if (isAsk(opened)) ASK[opened]();
  }, [opened]);
  return (
    <Variants>
      <Note>
        The root's host draws them (deep link ?open=confirm, choose, tell or
        prompt).
      </Note>
      <Button label="Confirm a loss" onPress={ASK.confirm} />
      <Button label="Choose one of two" onPress={ASK.choose} />
      <Button label="Tell" onPress={ASK.tell} />
      <Button label="Prompt for a name" onPress={ASK.prompt} />
    </Variants>
  );
}

const NOTIFY = {
  plain: () => snackbar.notify("Saved to your memories"),
  action: () =>
    snackbar.notify("Saved to Family memories", {
      action: { label: "Undo", onPress: NOTHING },
    }),
} as const;

const isNotice = (open: string | undefined): open is keyof typeof NOTIFY =>
  open !== undefined && open in NOTIFY;

export function SnackbarHostPage() {
  const opened = useOpened();
  useEffect(() => {
    if (isNotice(opened)) NOTIFY[opened]();
  }, [opened]);
  return (
    <Variants>
      <Note>The root's host draws it (deep link ?open=plain or action).</Note>
      <Button label="Notify" onPress={NOTIFY.plain} />
      <Button label="Notify with an action" onPress={NOTIFY.action} />
    </Variants>
  );
}
