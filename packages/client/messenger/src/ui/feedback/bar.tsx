import { LinearProgressIndicator } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { ProgressView } from "@expo/ui/swift-ui";
import { progressViewStyle, tint } from "@expo/ui/swift-ui/modifiers";
import { NativeHost } from "../primitives/NativeHost";
import { useTheme } from "../theme/useTheme";

/**
 * The bar itself, which says nothing to a screen reader (its owner does): the
 * system's linear progress view on iOS and Material 3's linear indicator on
 * Android (RFC §5.4), in the accent on the quiet fill. A share draws it
 * determinate; null leaves it indeterminate, which the native view animates.
 */
export function Bar(props: r<{ share: number | null }>) {
  const theme = useTheme();
  return (
    <NativeHost matchContents={{ vertical: true }}>
      {theme.platform === "android" ? (
        <LinearProgressIndicator
          {...(props.share === null ? {} : { progress: props.share })}
          color={theme.color.accent.fill}
          trackColor={theme.color.surface.screen.inset}
          modifiers={[fillMaxWidth()]}
        />
      ) : (
        <ProgressView
          {...(props.share === null ? {} : { value: props.share })}
          modifiers={[
            progressViewStyle("linear"),
            tint(theme.color.accent.fill),
          ]}
        />
      )}
    </NativeHost>
  );
}
