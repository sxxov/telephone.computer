import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { networkLabel } from "../format";

export type ChatsNoticesProps = {
  /** A draft could not be written to this phone. */
  draftsFailed: boolean;
  /** What the connections are doing, when it is worth saying; "" otherwise. */
  status: string;
  /** Networks whose chats could not be read. */
  failed: readonly SourceNetwork[];
  onRetry: () => void;
  /** No chat app is linked yet, or more accounts than are loaded exist. */
  offerLink: boolean;
  onLink: () => void;
};

/**
 * What needs saying above the chats, and nothing when all is well: a draft
 * that could not be saved, a network that did not read, and the way to link a
 * chat app. They sit under the search capsule and scroll with the list.
 */
export function ChatsNotices(props: r<ChatsNoticesProps>) {
  const theme = useTheme();
  const quiet =
    !props.draftsFailed &&
    props.status === "" &&
    props.failed.length === 0 &&
    !props.offerLink;
  if (quiet) return null;
  return (
    <View
      style={{
        paddingHorizontal: theme.space.lg,
        paddingBottom: theme.space.sm,
        gap: theme.space.xs,
      }}
    >
      {props.draftsFailed && (
        <View accessible accessibilityRole="alert">
          <Text role="callout" color="error">
            Drafts could not be saved on this device.
          </Text>
        </View>
      )}
      {props.status !== "" && (
        <Text role="caption" color="labelSecondary">
          {props.status}
        </Text>
      )}
      {props.failed.length > 0 && (
        <View>
          <Text role="callout" color="error">
            {`${props.failed.map(networkLabel).join(", ")} chats could not be read.`}
          </Text>
          <SecondaryButton
            variant="text"
            label="Try again"
            onPress={props.onRetry}
            layout={{ alignSelf: "flex-start" }}
          />
        </View>
      )}
      {props.offerLink && (
        <SecondaryButton
          variant="text"
          label="Link a chat app"
          onPress={props.onLink}
          layout={{ alignSelf: "flex-start" }}
        />
      )}
    </View>
  );
}
