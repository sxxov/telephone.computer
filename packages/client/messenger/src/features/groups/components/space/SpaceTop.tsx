import { View } from "react-native";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { SpaceIcon } from "../../../../ui/components/SpaceIcon";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { SpaceIconLook } from "../../icon";
import type { GroupItem } from "../../requests";

const STATUS_TEXT: Record<GroupItem["status"], string> = {
  provisioning: "Getting ready: AI is not available yet.",
  active: "Active.",
  paused: "Paused: AI and sharing are off until the Space is paid again.",
  expired: "Expired.",
};

/** The Space's icon above its name. */
const ICON_SIZE = 64;

export type SpaceTopProps = {
  /** The Space's name; null while it is read or when it is not the account's. */
  name: string | null;
  status: GroupItem["status"] | null;
  /** The Space's chosen icon, or null for none: its name's first letter is drawn instead. */
  icon: SpaceIconLook | null;
  /** Why there is no Space to show, or "". */
  notice: string;
  onMemories: () => void;
};

/**
 * The top of a Space: its icon, its name as the large title on iOS (Android
 * has it in the app bar), its status, and the way to the memories its members share.
 */
export function SpaceTop(props: r<SpaceTopProps>) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: theme.space.lg }}>
      {props.name !== null && (
        <View
          style={{
            paddingHorizontal: theme.space.xs,
            paddingBottom: theme.space.md,
          }}
        >
          <SpaceIcon look={props.icon} name={props.name} size={ICON_SIZE} />
        </View>
      )}
      {theme.platform === "ios" && props.name !== null && (
        <View style={{ paddingHorizontal: theme.space.xs }}>
          <Text role="largeTitle" header>
            {props.name}
          </Text>
        </View>
      )}
      <View
        style={{
          paddingHorizontal: theme.space.xs,
          paddingTop: theme.space.xs,
          paddingBottom: theme.space.lg,
        }}
      >
        <Text role="callout" color="labelSecondary">
          {props.status === null ? props.notice : STATUS_TEXT[props.status]}
        </Text>
      </View>
      {props.status !== null && (
        <ListGroup inset="icon">
          <ListRow
            title="Shared memories"
            chevron
            leading={<IconTile icon="memory" tone="tint" />}
            onPress={props.onMemories}
          />
        </ListGroup>
      )}
    </View>
  );
}
