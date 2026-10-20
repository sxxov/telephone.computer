import { ContentUnavailableView } from "@expo/ui/swift-ui";
import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { Icon } from "../../../ui/components/Icon";
import { NativeHost } from "../../../ui/components/NativeHost";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { Text } from "../../../ui/components/Text";
import { ICONS } from "../../../ui/icons";
import { useTheme } from "../../../ui/theme/useTheme";
import { TRY_AGAIN } from "../../../lib/copy";

export type ListStateProps = {
  /** `loading` waits for a read, `empty` says there is nothing to list, `failed` says a read did not work. */
  state: "loading" | "empty" | "failed";
  /** What is happening, or why there is nothing: "Reading memories…". */
  text: string;
  /** Tries a failed read again; a failed state without it has no button. */
  onRetry?: (() => void) | undefined;
};

/**
 * What a list shows in place of rows (C132). Waiting is the system's activity
 * indicator with its words. Nothing to show is the system's own empty state
 * (`ContentUnavailableView`) on iOS; Material 3 has no such component, so
 * Android draws the glyph and the words on the page. A failed read adds a text
 * button that reads again.
 */
export function ListState(props: r<ListStateProps>) {
  const theme = useTheme();
  if (props.state === "loading")
    return (
      <View style={{ paddingVertical: theme.space.xxl }}>
        <ActivityLabel label={props.text} />
      </View>
    );
  return (
    <View
      style={{
        alignItems: "center",
        gap: theme.space.sm,
        paddingVertical: theme.space.xxl,
        paddingHorizontal: theme.space.xl,
      }}
    >
      {theme.platform === "ios" ? (
        <NativeHost
          matchContents={{ vertical: true }}
          layout={{ width: "100%" }}
        >
          <ContentUnavailableView
            title={props.text}
            systemImage={ICONS.memory.ios}
          />
        </NativeHost>
      ) : (
        <>
          <Icon name="memory" size={32} color="mutedForeground" />
          <Text role="body" color="mutedForeground" center>
            {props.text}
          </Text>
        </>
      )}
      {props.state === "failed" && props.onRetry !== undefined && (
        <SecondaryButton
          variant="text"
          label={TRY_AGAIN}
          onPress={props.onRetry}
        />
      )}
    </View>
  );
}
