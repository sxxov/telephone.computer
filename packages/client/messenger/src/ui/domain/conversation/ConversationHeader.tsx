import type { SourceNetwork } from "@common/contracts/source";
import { useWindowDimensions, View } from "react-native";
import { Avatar } from "../../identity/Avatar";
import { NetworkBadge } from "../../identity/NetworkBadge";
import { SurfaceContext } from "../../primitives/surfaceContext";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";
import { pageSurface } from "../../screens/surfaces";
import { MEDIA } from "../../theme/media";
import { useTheme } from "../../theme/useTheme";

export type ConversationHeaderProps = {
  /** The chat's name. */
  title: string;
  /** The network the chat is on: its badge sits under the name. */
  network: SourceNetwork;
  /** A group's people, as words ("6 members"); left out for a direct chat and until known. */
  members?: string;
  avatar: {
    name: string;
    seed?: string;
    /** The photo's file; the monogram until it is there. */
    photo?: string;
    /** A group chat takes the group's shape on Android. */
    kind?: "person" | "group";
    /** The photo could not be drawn: the chat's owner may read it again. */
    onPhotoError?: () => void;
  };
  /** Opens the chat's settings. */
  onPress: () => void;
  /** What a screen reader says for the whole title: the chat, its size, and what it opens. */
  accessibilityLabel: string;
};

/**
 * The chat's title in the bar (ui.md 3.2): the 36 avatar beside the chat's
 * name, with the network badge and the member count under the name, so it
 * fits the native bar's height. It is one button that opens the chat's
 * settings, and takes at most a share of the screen's width, so a long name
 * stops short of the back button and of the Search button. It sits on the
 * bar's page colour, which the avatar's rings take. Put it in the bar with
 * `useBarActions`' `title`.
 */
export function ConversationHeader(props: r<ConversationHeaderProps>) {
  const theme = useTheme();
  const screen = useWindowDimensions();
  return (
    <SurfaceContext value={pageSurface(theme, "page")}>
      <View style={{ maxWidth: screen.width * MEDIA.title.share }}>
        <Touchable
          onPress={props.onPress}
          accessibilityLabel={props.accessibilityLabel}
        >
          <View
            style={{
              minHeight: theme.size.hit,
              flexDirection: "row",
              alignItems: "center",
              gap: theme.layout.item,
            }}
          >
            <Avatar size="inline" {...props.avatar} />
            <View style={{ flexShrink: 1 }}>
              <Text textStyle="rowTitle" strong lines={1}>
                {props.title}
              </Text>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: theme.spacing[1],
                }}
              >
                <NetworkBadge network={props.network} decorative />
                {props.members === undefined ? null : (
                  <Text textStyle="caption" tone="secondary" lines={1}>
                    {props.members}
                  </Text>
                )}
              </View>
            </View>
          </View>
        </Touchable>
      </View>
    </SurfaceContext>
  );
}
