import type { SourceNetwork } from "@common/contracts/source";
import { useState, type ReactElement } from "react";
import { useWindowDimensions, View } from "react-native";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import { Avatar } from "../../identity/Avatar";
import { NetworkBadge } from "../../identity/NetworkBadge";
import { SurfaceContext } from "../../primitives/surfaceContext";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";
import { TitleGlass } from "./TitleGlass";
import { useScrolledBarTone } from "../../screens/barTone";
import { pageSurface } from "../../screens/surfaces";
import { CONVERSATION, glassTrailing } from "../../theme/conversation";
import { useGlyphGrowth } from "../../primitives/iconSize";
import { screenMargin } from "../../theme/layout";
import type { Theme } from "../../theme/theme";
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
    /** The photo's file; the monogram until it is there. */
    photo?: string;
    /** A group chat takes the group's shape on Android. */
    kind?: "person" | "group";
    /** The photo could not be drawn: the chat's owner may read it again. */
    onPhotoError?: () => void;
    /** The chat has a photo that is still being read: the avatar is the skeleton's plate, never the monogram first (C146, T13). */
    photoPending?: boolean;
  };
  /** Opens the chat's settings. */
  onPress: () => void;
  /** What a screen reader says for the whole title: the chat, its size, and what it opens. */
  accessibilityLabel: string;
  /** Android: content is under the bar, which has taken its scrolled tone (`useBarUnder`), so the avatar's rings take it too. */
  under?: boolean;
  /**
   * The chat is not known yet (opened by a link or a notification before its list row is read, V7, C146): the title in its own
   * geometry, the avatar a plate and the name a placeholder line, and no word standing for the name. It acts as nothing until
   * the chat is known; `title` and `avatar` are then not read.
   */
  pending?: boolean;
};

const { bubble } = CONVERSATION;

/**
 * The width a title view has in the bar: the screen less, on each side, the
 * bar's margin, one bar button (the back chevron, which the system shortens
 * the back title to when the title needs the room, and Search) and the gap to
 * it. The iOS title is centred, so both sides are kept; Android's starts
 * after the back arrow and ends before Search, the same room.
 */
function barTitleWidth(theme: r<Theme>, width: number): number {
  const margin = screenMargin(theme.layout.screenMargins, width).title;
  return width - 2 * (margin + theme.size.hit + theme.layout.item);
}

/**
 * On iOS the glass capsule's room at each end of the title, which the title's own width gives up: the avatar sits as far
 * from the capsule's end as it does from its top and bottom (about 4 pt), so it is concentric with the end cap (T7). The
 * trailing end has more, from the capsule's height: the round end curves in at the lower line, so the member count has the
 * same air at every text size (K-4, `glassTrailing`).
 */
function glassRoom(
  theme: r<Theme>,
  height: number,
): { leading: number; trailing: number } {
  if (theme.platform !== "ios") return { leading: 0, trailing: 0 };
  return { leading: theme.spacing[1], trailing: glassTrailing(height) };
}

/**
 * The capsule's height: the title's own, which is the bar's touch target at the default text size and grows with the text's
 * glyphs beyond it, known from the first frame and then the height the title's view reports, so the room is right the moment
 * the capsule first draws and stays right at any text size.
 */
function useCapsuleHeight(theme: r<Theme>) {
  const growth = useGlyphGrowth("caption");
  const [measured, setMeasured] = useState<number | null>(null);
  return {
    height: measured ?? theme.size.hit * Math.max(1, growth),
    onLayout: (event: r<{ nativeEvent: { layout: { height: number } } }>) => {
      const next = event.nativeEvent.layout.height;
      if (measured === null || Math.abs(next - measured) >= 0.5)
        setMeasured(next);
    },
  };
}

/** The title's press target: a button that opens the chat's settings, or while the chat is not known a plain view that says so. */
function Held(
  props: r<{
    pending: boolean;
    onPress: () => void;
    accessibilityLabel: string;
    children: ReactElement;
  }>,
) {
  if (props.pending)
    return (
      <View accessible accessibilityLabel="Opening chat">
        {props.children}
      </View>
    );
  return (
    <Touchable
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel}
    >
      {props.children}
    </Touchable>
  );
}

/**
 * The chat's title in the bar (ui.md 3.2): the 36 avatar beside the chat's
 * name, with the network badge and the member count under the name, so it
 * fits the native bar's height. It is one button that opens the chat's
 * settings, and takes all the width between the back button and the Search
 * button, where a long name ends in an ellipsis (AD0-83; it stopped at about
 * half the bar). On iOS it is one system glass capsule (`TitleGlass`, C147). It sits on the bar's page colour, or its scrolled tone while
 * content is under the bar, which the avatar's rings take. Put it in the bar
 * with `useBarActions`' `title`.
 */
export function ConversationHeader(props: r<ConversationHeaderProps>) {
  const theme = useTheme();
  const pending = props.pending === true;
  const screen = useWindowDimensions();
  const scrolled = useScrolledBarTone();
  const page = pageSurface(theme, "page");
  const capsule = useCapsuleHeight(theme);
  const room = glassRoom(theme, capsule.height);
  return (
    <SurfaceContext
      value={props.under === true ? { ...page, fill: scrolled } : page}
    >
      <TitleGlass leading={room.leading} trailing={room.trailing}>
        <View
          style={{
            maxWidth:
              barTitleWidth(theme, screen.width) - room.leading - room.trailing,
          }}
        >
          <Held
            pending={pending}
            onPress={props.onPress}
            accessibilityLabel={props.accessibilityLabel}
          >
            <View
              onLayout={capsule.onLayout}
              style={{
                minHeight: theme.size.hit,
                flexDirection: "row",
                alignItems: "center",
                gap: theme.layout.item,
              }}
            >
              <Avatar
                size="inline"
                {...(pending ? { name: "", photoPending: true } : props.avatar)}
              />
              <View style={{ flexShrink: 1 }}>
                {pending ? (
                  <Shimmer>
                    <Skeleton.Line
                      textStyle="rowTitle"
                      width={bubble.namePending}
                    />
                  </Shimmer>
                ) : (
                  <Text textStyle="rowTitle" strong lines={1}>
                    {props.title}
                  </Text>
                )}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: theme.spacing[1],
                  }}
                >
                  <NetworkBadge network={props.network} decorative />
                  {props.members === undefined || pending ? null : (
                    <Text textStyle="caption" tone="secondary" lines={1}>
                      {props.members}
                    </Text>
                  )}
                </View>
              </View>
            </View>
          </Held>
        </View>
      </TitleGlass>
    </SurfaceContext>
  );
}
