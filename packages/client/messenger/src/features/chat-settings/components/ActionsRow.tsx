import { View } from "react-native";
import { ActionButton } from "../../../ui/components/ActionButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";

export type ActionsRowProps = {
  onSearch: () => void;
  /** The source app, in words ("WhatsApp"), and opening it. */
  openApp: {
    appName: string;
    busy: boolean;
    onOpen: () => void;
  };
  /** What the last Open in app said, such as that the app is not installed. */
  status: string | null;
};

/**
 * The actions under the header, as native round buttons: Search this chat, and
 * Open in app, which opens the source app on its own screen (every source has a
 * launch scheme, none a documented link into a chat). Mute is not here yet: the
 * read model keeps no mute state per chat (card M13). A failure is said in the
 * line under the buttons, and to a screen reader by the screen (`useAnnounce`).
 */
export function ActionsRow(props: r<ActionsRowProps>) {
  const theme = useTheme();
  return (
    <View style={{ marginTop: theme.space.xl, alignItems: "center" }}>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "center",
          gap: theme.space.sm - 2,
        }}
      >
        <ActionButton label="Search" icon="search" onPress={props.onSearch} />
        <ActionButton
          label="Open in app"
          accessibilityLabel={`Open ${props.openApp.appName}`}
          icon="openInApp"
          disabled={props.openApp.busy}
          onPress={props.openApp.onOpen}
        />
      </View>
      {props.status !== null && (
        <View
          style={{
            marginTop: theme.space.md,
            paddingHorizontal: theme.space.lg,
          }}
        >
          <Text role="caption" color="labelSecondary" center>
            {props.status}
          </Text>
        </View>
      )}
    </View>
  );
}
