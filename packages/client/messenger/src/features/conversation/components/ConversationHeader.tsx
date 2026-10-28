import type { SourceNetwork } from "@common/contracts/source";
import {
  ConversationHeader as ChatTitleView,
  useBarActions,
  useBarUnder,
} from "../../../ui";
import { countText } from "../../../lib/format";
import type { MediaImage } from "../../media/api";

export type ChatTitle = {
  title: string;
  network: SourceNetwork;
  /** A group's people, from the chat's list row; null for a direct chat and until known. */
  memberCount: number | null;
  /** The chat is a group: on Android its avatar takes the 4-sided cookie (ui.md 1.10); unknown or a person, a circle. */
  group?: boolean | null;
  /** The chat avatar's photo, read from the source; drawn over its initials once ready. */
  image: MediaImage;
  /** The chat has an avatar whose photo is not read yet: the bar's avatar is a plate until it is (C146). */
  photoPending?: boolean;
};

export type ConversationHeaderProps = {
  /** Null while the chat is not known: the bar shows the route's title, and no Search button. */
  chat: ChatTitle | null;
  /**
   * The chat is being found (opened by a link or a notification, its list row not read yet), on this network: the bar shows
   * the title's own geometry with a plate and a name placeholder, never a word in the name's place (V7).
   */
  finding?: SourceNetwork | null;
  onOpenSettings: () => void;
  onSearch: () => void;
};

function membersText(count: number | null): string | null {
  if (count === null) return null;
  return countText(count, "member");
}

/** What a screen reader says for the title: the chat, its size, and what it opens. */
function titleLabel(chat: r<ChatTitle>): string {
  return [chat.title, membersText(chat.memberCount)]
    .filter((part: string | null) => part !== null)
    .join(", ")
    .concat(". Open chat settings");
}

/** The kit's title view for a chat, from what the screen read of it. */
function titleOf(chat: r<ChatTitle>, onPress: () => void, under: boolean) {
  const members = membersText(chat.memberCount);
  return (
    <ChatTitleView
      title={chat.title}
      network={chat.network}
      accessibilityLabel={titleLabel(chat)}
      avatar={{
        name: chat.title,
        kind: chat.group === true ? "group" : "person",
        ...(chat.image.uri === null ? {} : { photo: chat.image.uri }),
        ...(chat.photoPending === true ? { photoPending: true } : {}),
        onPhotoError: chat.image.onError,
      }}
      onPress={onPress}
      under={under}
      {...(members === null ? {} : { members })}
    />
  );
}

/** The title view of a chat that is being found: no name, no photo, the network it is on. */
function pendingTitle(network: SourceNetwork, under: boolean) {
  return (
    <ChatTitleView
      pending
      title=""
      network={network}
      accessibilityLabel="Opening chat"
      avatar={{ name: "" }}
      onPress={() => undefined}
      under={under}
    />
  );
}

/**
 * The conversation's native bar (ui.md 3.2): the system back button, the
 * chat's title view that opens chat settings, and Search in this chat at the
 * trailing side; there is no menu. The route declares the bar itself (its
 * "Chat" title and, on iOS, the transparent bar over the timeline); the screen
 * sets only what comes from the chat, here, so the header is set in one place.
 */
export function ConversationHeader(props: r<ConversationHeaderProps>) {
  const { chat } = props;
  // Android: the bar takes its scrolled tone while messages run under it, and its title view follows.
  const under = useBarUnder();
  const finding = props.finding ?? null;
  const bar = useBarActions(
    chat === null
      ? finding === null
        ? {}
        : {
            title: pendingTitle(finding, under),
            // Search is the bar's from the first frame (the route has the chat's id), so the title's capsule, which fills the room
            // between the buttons, does not resize when the chat is found (V7, T13).
            trailing: [
              {
                label: "Search this chat",
                icon: "search",
                onPress: props.onSearch,
              },
            ],
          }
      : {
          title: titleOf(chat, props.onOpenSettings, under),
          trailing: [
            {
              label: "Search this chat",
              icon: "search",
              onPress: props.onSearch,
            },
          ],
        },
  );
  return chat === null && finding === null ? null : bar;
}
