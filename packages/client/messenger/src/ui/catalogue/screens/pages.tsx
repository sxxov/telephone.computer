import { Fragment, useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Callout,
  FormRow,
  FormScreen,
  FormSection,
  ListScreen,
  ScreenHeader,
  SheetScreen,
  type FormScreenProps,
  type ListScreenProps,
  type SelectionBarProps,
  type SheetScreenProps,
} from "../../index";
import { useBarRoom } from "../../screens/header/barRoom";
import { ListSheet } from "../../screens/ListSheet";
import { snackbar } from "../../overlays/snackbar";
import { useTheme } from "../../theme/useTheme";
import { NOTHING } from "../Demo";
import { sampleClock } from "../sampleTime";
import {
  CHATS,
  chatRow,
  pickedChatRow,
  personRow,
  useChatsHeader,
  useQuery,
  type SampleChat,
} from "./samples";

/**
 * The header stack alone, at the top of a page's content, over a few chats
 * as the chats page draws them (AD3-2): on iOS the plain page with full-bleed
 * rows, on Android the page tone with one raised container under the header
 * (`ListSheet`). `?display=inline`: the centred title alone;
 * `?display=inline&below=1`: the same with the content starting below the
 * bar, as Forward To's pinned picker does. A tap on the search field shows
 * its active state: the title and pills give way.
 */
export function ScreenHeaderPage() {
  const header = useChatsHeader();
  const query = useQuery();
  const inline = query.display === "inline";
  const android = useTheme().platform === "android";
  // The page starts under the bar by the bar's own height, as the templates do, not by the system's inset adjustment (AD1-17).
  const bar = useBarRoom(inline && query.below === "1", !inline);
  const rows = CHATS.slice(0, 6).map((chat: r<SampleChat>) => (
    <Fragment key={chat.id}>{chatRow(chat)}</Fragment>
  ));
  return (
    <ScrollView
      onLayout={bar.onLayout}
      contentInsetAdjustmentBehavior="never"
      // The sheet under the header runs to the bottom edge, as the chats page's does.
      contentContainerStyle={{ flexGrow: 1, paddingTop: bar.room }}
    >
      {inline ? (
        <ScreenHeader
          title="Message info"
          display="inline"
          surface="plain"
          {...(query.below === "1" ? { opaque: true } : {})}
        />
      ) : (
        <ScreenHeader {...header} surface="plain" />
      )}
      {android ? <ListSheet fill>{rows}</ListSheet> : rows}
    </ScrollView>
  );
}

/**
 * The chats page: the plain list (Android's rounded container) with its bar
 * buttons and a callout above the rows, reading more at its end; a tap on the
 * search field shows the results in the rows' place (and on Android the
 * toolbar gives way to the field).
 */
function ChatsList() {
  const list: ListScreenProps<SampleChat> = {
    header: useChatsPageHeader(),
    before: (
      <Callout
        body="Opening connections"
        layout={{ margin: { horizontal: "screenMargin", bottom: "item" } }}
      />
    ),
    searchResults: (
      <Callout
        icon="search"
        body="Results for the search show here."
        layout={{ margin: "screenMargin" }}
      />
    ),
    items: CHATS,
    keyOf: (chat) => chat.id,
    renderItem: chatRow,
    status: { state: "loading", label: "Reading chats…" },
    onEndReached: NOTHING,
  };
  return <ListScreen {...list} />;
}

/** People in groups on the page tone, with a bottom action. */
function PeopleList() {
  const list: ListScreenProps<SampleChat> = {
    header: { title: "Members" },
    surface: "page",
    items: CHATS.slice(0, 8),
    keyOf: (chat) => chat.id,
    renderItem: (chat) => personRow(chat, Number(chat.id), 8),
    action: { primary: { label: "Invite people", onPress: NOTHING } },
  };
  return <ListScreen {...list} />;
}

/** A list with nothing in it yet. */
function EmptyList() {
  const list: ListScreenProps<SampleChat> = {
    header: { title: "Starred" },
    items: [],
    keyOf: (chat) => chat.id,
    renderItem: chatRow,
    empty: {
      icon: "star",
      title: "No starred messages",
      body: "Star a message to find it here.",
    },
  };
  return <ListScreen {...list} />;
}

/** The chats page's own header: the person's avatar, Compose, search and the Spaces' pills. */
function useChatsPageHeader(): ListScreenProps<SampleChat>["header"] {
  const header = useChatsHeader();
  return {
    ...header,
    actions: {
      leading: {
        label: "Settings",
        avatar: { name: "Aisha Rahman" },
        onPress: NOTHING,
      },
      trailing: [{ label: "Compose", icon: "compose", onPress: NOTHING }],
    },
  };
}

/**
 * A list whose rows are still being read (OWN-6): the loaded page's own layout (its header, search and pills, and on
 * Android its container), with placeholder rows of the chat row's shape filling the window under one shimmer.
 * `pills`: the Spaces' pills are still being read too, so the bar keeps its row with its pills hidden.
 */
function LoadingList(props: r<{ pills: boolean }>) {
  const header = useChatsPageHeader();
  const list: ListScreenProps<SampleChat> = {
    header: { ...header, filtersPending: props.pills },
    items: [],
    keyOf: (chat) => chat.id,
    renderItem: chatRow,
    skeleton: {
      density: "chat",
      leading: "avatar",
      subtitle: true,
      time: true,
      label: "Loading chats",
    },
  };
  return <ListScreen {...list} />;
}

/** How long the arrival sample waits before its chats come, in milliseconds. */
const ARRIVAL_AFTER_MS = 1500;

/**
 * The loading sample arriving (OWN-6): placeholder rows and pills for 1.5 s, then the chats, which fade in over the
 * placeholders in place (a recording at 10 per second shows the cross-fade and that nothing moves).
 */
function ArrivingList() {
  const header = useChatsPageHeader();
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), ARRIVAL_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const list: ListScreenProps<SampleChat> = {
    header: { ...header, filtersPending: !arrived },
    items: arrived ? CHATS : [],
    keyOf: (chat) => chat.id,
    renderItem: chatRow,
    ...(arrived
      ? {}
      : {
          skeleton: {
            density: "chat",
            leading: "avatar",
            subtitle: true,
            time: true,
            label: "Loading chats",
          },
        }),
  };
  return <ListScreen {...list} />;
}

/**
 * `?surface=page`: groups on the page tone; `?state=empty`: the empty state; `?state=loading`: the chats page's layout
 * with placeholder rows; `?state=pending`: the same with the pills' row reserved and hidden too; `?state=arrive`: it then receives its chats after 1.5 s; else the chats.
 */
export function ListScreenPage() {
  const query = useQuery();
  if (query.state === "empty") return <EmptyList />;
  if (query.state === "loading") return <LoadingList pills={false} />;
  if (query.state === "pending") return <LoadingList pills />;
  if (query.state === "arrive") return <ArrivingList />;
  return query.surface === "page" ? <PeopleList /> : <ChatsList />;
}

/** The groups of the sample settings form. */
function SettingsSections() {
  return (
    <>
      <FormSection title="Account">
        <FormRow
          title="Aisha Rahman"
          subtitle="aisha@example.com"
          leading={{ kind: "avatar", name: "Aisha Rahman" }}
          trailing={{ kind: "chevron" }}
          onPress={NOTHING}
        />
      </FormSection>
      <FormSection
        title="Notifications"
        footer="Sender names and previews show on this phone only."
      >
        <FormRow
          title="Replies needed"
          leading={{ kind: "icon", icon: "bell" }}
          trailing={{ kind: "switch", value: true, onChange: NOTHING }}
        />
        <FormRow
          title="Quiet hours"
          leading={{ kind: "icon", icon: "clock" }}
          trailing={{ kind: "value", value: sampleClock(22, 0) }}
          onPress={NOTHING}
        />
      </FormSection>
      <FormSection title="Memories">
        <FormRow
          title="View memories"
          leading={{ kind: "tile", icon: "memory" }}
          trailing={{ kind: "value", value: "12", chevron: true }}
          onPress={NOTHING}
        />
      </FormSection>
    </>
  );
}

/** Chat settings' top: the profile with its actions under the photo (§0 R-13). */
const CHAT_PAGE: Omit<FormScreenProps, "children"> = {
  header: { title: "Chat Settings", display: "inline" },
  profile: {
    name: "Tan family",
    subtitle: "6 members",
    badge: "whatsapp",
    actions: [
      { key: "search", label: "Search", icon: "search", onPress: NOTHING },
      {
        key: "open",
        label: "Open in app",
        icon: "openInApp",
        onPress: NOTHING,
      },
    ],
  },
};

/**
 * A settings page: the header stack over native groups, with its bottom
 * action (`?profile=chat`: a chat's profile as the form's first block).
 */
export function FormScreenPage() {
  const page: Omit<FormScreenProps, "children"> =
    useQuery().profile === "chat"
      ? CHAT_PAGE
      : {
          header: { title: "Settings" },
          // Save tells with a notice, which rests above the action area's button (the area's reach is the snackbar's lift).
          action: {
            primary: {
              label: "Save",
              onPress: () => snackbar.notify("Saved to your settings"),
            },
          },
        };
  return (
    <FormScreen {...page}>
      <SettingsSections />
    </FormScreen>
  );
}

/**
 * A sheet route on the modal surface: its title on both platforms, a form on
 * the modal pairs, the action. The page is a whole screen, so on Android it
 * starts under the status bar, where a sheet at its full height stops (the
 * native sheet keeps the top inset; AD0-116).
 */
export function SheetScreenPage() {
  const { top } = useSafeAreaInsets();
  const android = useTheme().platform === "android";
  const sheet: Omit<SheetScreenProps, "children"> = {
    title: "Sources",
    onClose: NOTHING,
    action: { primary: { label: "Done", onPress: NOTHING } },
  };
  return (
    <View style={{ flex: 1, paddingTop: android ? top : 0 }}>
      <SheetScreen {...sheet}>
        <FormScreen>
          <SettingsSections />
        </FormScreen>
      </SheetScreen>
    </View>
  );
}

const BAR: SelectionBarProps = {
  title: "2 selected",
  actions: [
    {
      key: "forward",
      label: "Forward",
      icon: "forwardMessage",
      onPress: NOTHING,
    },
    { key: "copy", label: "Copy", icon: "copy", onPress: NOTHING },
    {
      key: "delete",
      label: "Delete",
      icon: "trash",
      tone: "destructive",
      onPress: NOTHING,
    },
  ],
  menu: {
    accessibilityLabel: "More actions",
    items: [
      { key: "reply", label: "Reply", icon: "reply" },
      { key: "star", label: "Star", icon: "star" },
    ],
    onSelect: NOTHING,
  },
  onClose: NOTHING,
};

/**
 * Selection mode over a list: the bar takes the count, the close and the
 * actions. The sample is a list longer than the screen (AD0-65): its rows
 * scroll under the bottom capsule as under any system toolbar, and its last
 * row rests above it at the end.
 */
export function SelectionBarPage() {
  const list: ListScreenProps<SampleChat> = {
    header: { title: "Chats", display: "inline" },
    items: CHATS,
    keyOf: (chat) => chat.id,
    renderItem: pickedChatRow,
  };
  return <ListScreen {...list} selection={BAR} />;
}
