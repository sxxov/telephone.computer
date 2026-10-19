import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { NetworkBadge } from "../../../ui/components/NetworkBadge";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { MediaImage } from "../../media/api";
import { detailText } from "../text";

/** The chat avatar at the top of the settings (ui.md 1.4). */
const AVATAR = 96;

export type ProfileHeaderProps = {
  title: string;
  network: SourceNetwork;
  /** Keeps the avatar's tint the one the chat has in the list. */
  seed: string;
  image: MediaImage;
  /** From the read model once it gives group sizes (M13); null until then. */
  memberCount: number | null;
  /** A group chat: on Android its avatar is M3 Expressive's 4-sided cookie (ui.md 1.10); a person's stays a circle. */
  group?: boolean | null;
};

/** The chat's avatar, name, source app badge and size, centred under the bar. */
export function ProfileHeader(props: r<ProfileHeaderProps>) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center" }}>
      <Avatar
        name={props.title}
        seed={props.seed}
        size={AVATAR}
        image={props.image}
        shape={{ role: props.group === true ? "group" : "person" }}
        // A shaped photo is cut out of the grouped page the header sits on.
        ring="backgroundGrouped"
      />
      <View
        style={{ marginTop: theme.space.md, paddingHorizontal: theme.space.lg }}
      >
        <Text role="title" strong center header>
          {props.title}
        </Text>
      </View>
      <View
        style={{
          marginTop: theme.space.xs,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm - 2,
        }}
      >
        <NetworkBadge
          network={props.network}
          // Android: the ring takes the grouped page's colour, so the badge reads as cut out of it.
          {...(theme.platform === "android"
            ? { ring: "backgroundGrouped" as const }
            : {})}
        />
        <Text role="callout" color="mutedForeground">
          {detailText(props.network, props.memberCount)}
        </Text>
      </View>
    </View>
  );
}
