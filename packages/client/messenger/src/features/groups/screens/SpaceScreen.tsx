import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SectionHeader } from "../../../ui/components/SectionHeader";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ChatListRow } from "../../chats/merge";
import {
  useChangeSelection,
  usePaidAccount,
  usePaidGroup,
  useSelection,
  type ReadyAccount,
} from "../api";
import { chatSections, chooserItems } from "../chooser";
import { ChooserControls, ChooserList } from "../components/flow/ChooserParts";
import { StepFrame, useFrameInsets } from "../components/flow/StepFrame";
import { InviteLinkSection } from "../components/space/InviteLinkSection";
import { InviteSection } from "../components/space/InviteSection";
import { IssuedInvitations } from "../components/space/IssuedInvitations";
import { LeaveDeleteSection } from "../components/space/LeaveDeleteSection";
import { MembersSection } from "../components/space/MembersSection";
import { SpaceIconSection } from "../components/space/SpaceIconSection";
import { SpaceTop } from "../components/space/SpaceTop";
import { useEveryChat } from "../hooks/useEveryChat";
import { iconLook } from "../icon";
import type { GroupItem } from "../requests";
import {
  chatsToRegister,
  isSelected,
  selectAll,
  selectionSummary,
  stopFutureChats,
  toggleChat,
  type SelectionChange,
  type SelectionRead,
} from "../selection";
import { accountText, changeText, errorText } from "../text";

/** The back control: the screen before, or Chats when the Space was opened cold. */
function useBack() {
  const router = useRouter();
  return {
    label: "Back",
    icon: "back" as const,
    onPress: () =>
      router.canGoBack() ? router.back() : router.replace("/chats"),
  };
}

/** The caption under Shared chats: what the selection means, or why it is not known. */
function chatsCaption(read: r<SelectionRead>, failed: boolean): string {
  if (failed) return "Could not read this Space's chats.";
  switch (read.kind) {
    case "loading":
    case "changed":
      return "Reading this Space's chats…";
    case "not_authorized":
      return "You no longer have access to this Space.";
    case "ready":
      return read.selection.complete
        ? selectionSummary(read.selection)
        : `${selectionSummary(read.selection)} Reading more of the Space's chats…`;
  }
}

/** A Space that cannot be shown: why, under the frame's header. */
function SpaceNotice(props: r<{ text: string }>) {
  const theme = useTheme();
  const inset = useFrameInsets();
  const back = useBack();
  return (
    <StepFrame title="Space" leading={back}>
      <View
        style={{
          paddingTop: inset.top,
          paddingHorizontal: theme.space.xl,
        }}
      >
        <Text role="body" color="labelSecondary">
          {props.text}
        </Text>
      </View>
    </StepFrame>
  );
}

/** The title and captions above the chats a Space shares. */
function SharedChatsHeading(props: r<{ caption: string; status: string }>) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: theme.space.lg }}>
      <SectionHeader title="Shared chats" />
      <View
        style={{
          paddingHorizontal: theme.space.xs,
          paddingBottom: theme.space.md,
        }}
      >
        <Text role="caption" color="labelSecondary">
          Members see memories from the shared chats, never the messages.
        </Text>
        <Text role="caption" color="labelSecondary">
          {props.caption}
        </Text>
        {props.status !== "" && (
          <Text role="caption" color="error">
            {props.status}
          </Text>
        )}
      </View>
    </View>
  );
}

/**
 * The chats a Space shares and how they change: the chats on this phone, the
 * Space's selection read page by page, and the change that adding, removing
 * or Select All asks for (owners and admins only).
 */
function useSpaceChats(account: ReadyAccount, group: r<GroupItem>) {
  const { chats } = useEveryChat();
  const selection = useSelection(account, group.groupId);
  const change = useChangeSelection(account, group.groupId);
  const [query, setQuery] = useState("");
  const ready =
    selection.read.kind === "ready" ? selection.read.selection : null;
  const items = useMemo(
    () => chooserItems(chatSections(chats.rows, query)),
    [chats.rows, query],
  );
  // The server learns the chats a change names before the change; M3's sync
  // service registers synced chats as it finds them.
  const apply = (next: r<SelectionChange> | null) => {
    if (ready !== null && next !== null)
      change.mutate({
        change: next,
        chats: chatsToRegister(ready, next, chats.rows),
      });
  };
  return {
    chats,
    query,
    setQuery,
    items,
    ready,
    apply,
    caption: chatsCaption(selection.read, selection.failed),
    locked: group.role === "member" || ready === null || change.isPending,
    status: change.isError
      ? errorText(change.error)
      : change.data === undefined
        ? ""
        : changeText(change.data),
  };
}

/** The chats shared with a Space, below its members; owners and admins change them. */
function SpaceBody(props: r<{ account: ReadyAccount; group: GroupItem }>) {
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const inset = useFrameInsets();
  const { group, account } = props;
  const space = useSpaceChats(account, group);
  const { ready } = space;
  return (
    <ChooserList
      header={
        <View style={{ paddingTop: inset.top }}>
          <SpaceTop
            name={group.name}
            status={group.status}
            icon={iconLook(group.icon)}
            notice=""
            onMemories={() =>
              router.push({
                pathname: "/memories/group",
                params: { groupId: group.groupId },
              })
            }
          />
          <MembersSection account={account} group={group} />
          <InviteLinkSection account={account} group={group} />
          <InviteSection account={account} group={group} />
          <IssuedInvitations />
          <SpaceIconSection account={account} group={group} />
          <SharedChatsHeading caption={space.caption} status={space.status} />
          <ChooserControls
            query={space.query}
            onQuery={space.setQuery}
            all={ready?.mode === "all"}
            disabled={space.locked}
            onToggleAll={() => {
              if (ready !== null)
                space.apply(
                  ready.mode === "all"
                    ? stopFutureChats(ready)
                    : selectAll(ready),
                );
            }}
          />
        </View>
      }
      items={space.items}
      isSelected={(chatKey: string) =>
        ready !== null && isSelected(ready, chatKey)
      }
      onToggle={(row: r<ChatListRow>) => {
        if (ready !== null) space.apply(toggleChat(ready, row.chatKey));
      }}
      disabled={space.locked}
      empty={
        space.chats.pending
          ? "Reading chats…"
          : space.query.trim() === ""
            ? "No chats on this phone yet."
            : "No chats match your search."
      }
      footer={<LeaveDeleteSection account={account} group={group} />}
      bottomInset={insets.bottom + theme.space.xxxl}
    />
  );
}

function ReadySpace(props: r<{ account: ReadyAccount; groupId: string }>) {
  const { group, settled } = usePaidGroup(props.account, props.groupId);
  const back = useBack();
  if (group === null)
    return (
      <SpaceNotice
        text={settled ? "This Space is not in your Spaces." : "Loading Space…"}
      />
    );
  return (
    <StepFrame title={group.name} leading={back}>
      <SpaceBody account={props.account} group={group} />
    </StepFrame>
  );
}

/** `groups/[id]`: one Space, its members and the chats it shares. */
export function SpaceScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const paid = usePaidAccount();
  return paid.kind === "ready" ? (
    <ReadySpace account={paid.account} groupId={params.id} />
  ) : (
    <SpaceNotice text={accountText(paid.kind)} />
  );
}
