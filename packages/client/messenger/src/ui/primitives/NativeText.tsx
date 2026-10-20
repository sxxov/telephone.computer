import { Text as ComposeText } from "@expo/ui/jetpack-compose";
import { Text as SwiftUIText } from "@expo/ui/swift-ui";
import { font } from "@expo/ui/swift-ui/modifiers";
import { nativeFont, type TypeStyleName } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";

type NativeTextProps = {
  textStyle: TypeStyleName;
  strong?: boolean;
  children: string;
};

/**
 * Text inside a SwiftUI or Compose host, in the same type style as React
 * Native text (`nativeFont`). Kit only: features have no native hosts. UL-10
 * adds the colour roles and a line limit.
 */
export function NativeText(props: r<NativeTextProps>) {
  const theme = useTheme();
  const strong = props.strong === true;
  if (theme.platform === "ios")
    return (
      <SwiftUIText
        modifiers={[font(nativeFont(props.textStyle, "ios", { strong }))]}
      >
        {props.children}
      </SwiftUIText>
    );
  return (
    <ComposeText style={nativeFont(props.textStyle, "android", { strong })}>
      {props.children}
    </ComposeText>
  );
}
