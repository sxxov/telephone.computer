import { Fragment } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Callout,
  FormRow,
  FormScreen,
  FormSection,
  ListScreen,
  ScreenHeader,
  SelectionBar,
  SheetScreen,
  Surface,
  type FormScreenProps,
  type ListScreenProps,
  type SelectionBarProps,
  type SheetScreenProps,
} from "../../index";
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
 * The header stack alone, at the top of a page's content, over a few chats:
 * the large title, search and pills (`?display=inline`: the centred title
 * alone; `?display=inline&below=1`: the same with the content starting below
 * the bar, as Forward To's pinned picker does). A tap on the search field
 * shows its active state: the title and pills give way.
 */
export function ScreenHeaderPage() {
  const header = useChatsHeader();
  const query = useQuery();
  const inline = query.display === "inline";
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic">
      {inline ? (
        <ScreenHeader
          title="Message info"
          display="inline"
          {...(query.below === "1" ? { opaque: true } : {})}
        />
      ) : (
        <ScreenHeader {...header} />
      )}
      {/* The rows as a page on the page tone draws them: one rounded raised group under the header, never a square-edged slab that no screen draws (AD0-64). */}
      <Surface
        level="raised"
        layout={{ margin: { horizontal: "screenMargin", top: "item" } }}
      >
        {CHATS.slice(0, 6).map((chat: r<SampleChat>) => (
          <Fragment key={chat.id}>{chatRow(chat)}</Fragment>
        ))}
      </Surface>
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
  const header = useChatsHeader();
  const list: ListScreenProps<SampleChat> = {
    header: {
      ...header,
      actions: {
        leading: {
          label: "Settings",
          avatar: { name: "Aisha Rahman" },
          onPress: NOTHING,
        },
        trailing: [{ label: "Compose", icon: "compose", onPress: NOTHING }],
      },
    },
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

/** `?surface=page`: groups on the page tone; `?state=empty`: the empty state; else the chats. */
export function ListScreenPage() {
  const query = useQuery();
  if (query.state === "empty") return <EmptyList />;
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
          leading={{ kind: "tile", icon: "memory", tone: "accent" }}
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
          action: { primary: { label: "Save", onPress: NOTHING } },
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

/** Selection mode over a list: the bar takes the count, the close and the actions. */
export function SelectionBarPage() {
  const list: ListScreenProps<SampleChat> = {
    header: { title: "Chats", display: "inline" },
    items: CHATS,
    keyOf: (chat) => chat.id,
    renderItem: pickedChatRow,
  };
  return (
    <>
      <ListScreen {...list} />
      <SelectionBar {...BAR} />
    </>
  );
}
