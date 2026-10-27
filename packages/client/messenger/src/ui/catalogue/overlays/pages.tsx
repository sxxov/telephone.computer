import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import {
  Bubble,
  Button,
  ContextMenu,
  dialogs,
  IconButton,
  InfoPopover,
  ListSection,
  Menu,
  MessageRow,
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
  useBubbleWidth,
} from "../../index";
import { Cluster, NOTHING, Note, Variant, Variants } from "../Demo";
import { OnConversation } from "../domain/conversation";
import { sampleClock } from "../sampleTime";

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
            icon="more"
            accessibilityLabel="More actions"
            menu={{ items: ACTIONS, onSelect: NOTHING }}
          />
          <IconButton icon="add" accessibilityLabel="Add" onPress={NOTHING} />
        </Cluster>
      </Variant>
    </Variants>
  );
}

/**
 * The message the menu lifts, drawn as the conversation draws it: an opaque
 * bubble on the conversation's page, so the lifted preview, which has no
 * platter of its own, never shows the page through it where the system moves
 * it to make room for the menu (AD0-20: plain text showed the row under it).
 */
/** The sample message's words: two lines, as wide as a bubble grows. */
const TEXT = "See you at 8, I will bring the cake and the candles";

/** The sample bubble's corners: a tail corner at the bottom left, as an incoming message's last bubble has. */
const SAMPLE_CORNERS = {
  topLeft: 18,
  topRight: 18,
  bottomRight: 18,
  bottomLeft: 6,
} as const;

/**
 * The sample takes the width the conversation gives a bubble the menu hosts (iOS: a native view that sizes to its
 * content, so a percentage of the row would have nothing to take 78% of), not a share of whatever wraps it: a message
 * with reactions sits in a row beside nothing and set at a narrower measure than the same message above it, four
 * lines for two (the art director's check of main, AD5-3).
 */
function Message() {
  // The time as the phone writes it (AD0-88), the same formatter the conversation uses.
  const time = sampleClock(8, 44);
  const width = useBubbleWidth(false);
  return (
    <Bubble
      {...(width === undefined ? {} : { width })}
      view={{
        mine: false,
        corners: SAMPLE_CORNERS,
        name: null,
        quote: null,
        text: TEXT,
        removed: false,
        time,
        sentAt: 0,
        edited: false,
        status: null,
        photo: false,
        label: `${TEXT}, ${time}`,
      }}
      words={() => <Text textStyle="body">{TEXT}</Text>}
      media={null}
      sparkle={null}
    />
  );
}

const CONTEXT: Omit<ContextMenuProps, "children"> = {
  id: "sample",
  corners: SAMPLE_CORNERS,
  items: [
    { key: "reply", label: "Reply", icon: "reply" },
    { key: "copy", label: "Copy", icon: "copy", disabled: true },
    {
      key: "delete",
      label: "Delete",
      icon: "trash",
      tone: "destructive",
      group: "end",
    },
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
    {
      emoji: "😮",
      label: "Surprised",
      accessibilityLabel: "React with Surprised",
    },
    { emoji: "😢", label: "Sad", accessibilityLabel: "React with Sad" },
    {
      emoji: "🙏",
      label: "Folded hands",
      accessibilityLabel: "React with Folded hands",
    },
  ],
  onReact: NOTHING,
  remove: { label: "Remove reaction", onPress: NOTHING },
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
        (the preview module's menu where the build has it: the message lifted in
        its own corners with its original hidden over the dimmed page, the six
        reactions as a capsule just above it and the menu just below, its groups
        as sections, a disabled item and the memories under their title; a
        message's own reactions at rest are lifted and hidden with it and the
        menu opens under them, and the whole group stays above the composer; the
        full SwiftUI menu where the build lacks the module), selection mode on
        Android.
      </Note>
      <OnConversation>
        <Variants>
          <Variant name="Actions">
            <ContextMenu {...CONTEXT}>
              <Message />
            </ContextMenu>
          </Variant>
          <Variant name="With the reactions palette and the message's memories">
            <ContextMenu {...CONTEXT} reactions={REACTIONS} sections={MEMORIES}>
              <Message />
            </ContextMenu>
          </Variant>
          <Variant name="A message with reactions at rest: the capsule under it is lifted with it, and the menu opens under the capsule (iOS)">
            <MessageRow
              mine={false}
              avatar="none"
              gap="between"
              photo={null}
              grouped={false}
              reactions={[{ emoji: "👍", count: 1, mine: true }]}
              reactionsId="sample-reactions"
              bubble={
                <ContextMenu
                  {...CONTEXT}
                  reactions={REACTIONS}
                  attached="sample-reactions"
                >
                  <Message />
                </ContextMenu>
              }
            />
          </Variant>
        </Variants>
      </OnConversation>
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
