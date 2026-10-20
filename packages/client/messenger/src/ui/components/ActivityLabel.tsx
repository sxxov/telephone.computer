import { CircularProgressIndicator } from "@expo/ui/jetpack-compose";
import { size as composeSize } from "@expo/ui/jetpack-compose/modifiers";
import { ProgressView } from "@expo/ui/swift-ui";
import { progressViewStyle, tint } from "@expo/ui/swift-ui/modifiers";
import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { NativeHost } from "./NativeHost";
import { Text } from "./Text";

/** The spinner's diameter, in points or dp. */
const SPINNER = 20;
/** Material's circular indicator is drawn with this stroke at that size, in dp. */
const STROKE = 3;

export type ActivityLabelProps = {
  /** What is being waited for, drawn after the spinner and spoken as the indicator's label: "Reading chats…". */
  label: string;
  /** The label's type: `body` on an empty page, `caption` under a list. */
  role?: "body" | "caption";
  layout?: Layout | undefined;
};

/**
 * @deprecated Use the kit's `Spinner` (`src/ui/feedback`, UL-15). Kept until the screen cards move its users.
 *
 * An indeterminate activity indicator with its words: the system spinner
 * (`ProgressView`) on iOS, Material 3's circular progress indicator on Android,
 * in the tint, then the label. The two are one element for a screen reader, a
 * busy progress bar named by the label; the native spinner is not read on its
 * own. The spinner draws its own motion, as the system's does.
 */
export function ActivityLabel(props: r<ActivityLabelProps>) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityState={{ busy: true }}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: theme.space.sm,
        },
        props.layout,
      ]}
    >
      <NativeHost size={{ width: SPINNER, height: SPINNER }}>
        {theme.platform === "android" ? (
          <CircularProgressIndicator
            color={theme.tokens.primary}
            strokeWidth={STROKE}
            modifiers={[composeSize(SPINNER, SPINNER)]}
          />
        ) : (
          <ProgressView
            modifiers={[
              progressViewStyle("circular"),
              tint(theme.tokens.primary),
            ]}
          />
        )}
      </NativeHost>
      <Text role={props.role ?? "body"} color="mutedForeground" center>
        {props.label}
      </Text>
    </View>
  );
}
