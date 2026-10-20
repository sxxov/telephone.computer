import {
  ContainedLoadingIndicator,
  LoadingIndicator,
} from "@expo/ui/jetpack-compose";
import { size as composeSize } from "@expo/ui/jetpack-compose/modifiers";
import { ProgressView } from "@expo/ui/swift-ui";
import { controlSize, progressViewStyle } from "@expo/ui/swift-ui/modifiers";
import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { NativeHost } from "./NativeHost";

/** M3's loading indicator: 48 dp, its shapes morphing inside 38 dp. */
const SIZE = 48;

export type LoadingProps = {
  /** What is being waited for: the indicator's spoken label. */
  label: string;
  /** Android: the indicator on its own container, for a wait over content. */
  contained?: boolean;
  layout?: Layout | undefined;
};

/**
 * @deprecated Use the kit's `Spinner` with `size="large"` (`src/ui/feedback`, UL-15). Kept until the screen cards move its users.
 *
 * A short indeterminate wait, such as a page loading. Android: M3
 * Expressive's loading indicator, the polygon that morphs through Material's
 * shapes, in the primary colour (on its container when `contained`). iOS: the
 * system's large spinner. A wait the person should read about uses
 * `ActivityLabel`; progress with an amount uses `ProgressBar`.
 */
export function Loading(props: r<LoadingProps>) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityState={{ busy: true }}
      style={[{ alignItems: "center", justifyContent: "center" }, props.layout]}
    >
      <NativeHost size={{ width: SIZE, height: SIZE }}>
        {theme.platform === "ios" ? (
          <ProgressView
            modifiers={[progressViewStyle("circular"), controlSize("large")]}
          />
        ) : props.contained === true ? (
          <ContainedLoadingIndicator
            color={theme.tokens.primaryForeground}
            containerColor={theme.tokens.primary}
            modifiers={[composeSize(SIZE, SIZE)]}
          />
        ) : (
          <LoadingIndicator
            color={theme.tokens.primary}
            modifiers={[composeSize(SIZE, SIZE)]}
          />
        )}
      </NativeHost>
    </View>
  );
}
