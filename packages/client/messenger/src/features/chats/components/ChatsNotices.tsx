import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { AccountNotice } from "../../connections/account-status";
import { networkLabel } from "../../../lib/network";
import { TRY_AGAIN } from "../../../lib/copy";

export type ChatsNoticesProps = {
  /** A draft could not be written to this phone. */
  draftsFailed: boolean;
  /** What the sources hold back or ask of an account (M12), most urgent first. */
  accountNotices: readonly AccountNotice[];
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
 * What needs saying above the chats, and nothing when all is well: a source
 * that holds an account back or asks something of it, a draft that could not
 * be saved, a network that did not read, and the way to link a chat app. They
 * sit under the search capsule and scroll with the list.
 */
export function ChatsNotices(props: r<ChatsNoticesProps>) {
  const theme = useTheme();
  const quiet =
    props.accountNotices.length === 0 &&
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
      {props.accountNotices.map((notice: r<AccountNotice>) => (
        <View key={notice.text} accessible accessibilityRole="alert">
          <Text
            role="callout"
            color={notice.tone === "blocked" ? "failure" : "foreground"}
          >
            {notice.text}
          </Text>
        </View>
      ))}
      {props.draftsFailed && (
        <View accessible accessibilityRole="alert">
          <Text role="callout" color="failure">
            Drafts could not be saved on this device.
          </Text>
        </View>
      )}
      {props.status !== "" && (
        <Text role="caption" color="mutedForeground">
          {props.status}
        </Text>
      )}
      {props.failed.length > 0 && (
        <View>
          <Text role="callout" color="failure">
            {`${props.failed.map(networkLabel).join(", ")} chats could not be read.`}
          </Text>
          <SecondaryButton
            variant="text"
            label={TRY_AGAIN}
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
