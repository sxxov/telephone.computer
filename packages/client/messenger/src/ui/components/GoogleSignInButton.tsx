import {
  Button as SwiftButton,
  HStack,
  RNHostView,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
} from "@expo/ui/swift-ui/modifiers";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { BOTTOM_ACTION } from "../theme/expressive";
import { GOOGLE_BUTTON } from "../theme/tokens";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { hitSlopFor } from "./hit";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { NativeHost } from "./NativeHost";
import { Text } from "./Text";

// Google's sign-in button artwork: its four-colour "G", a thin edge and a
// label, in Google's two published themes (`GOOGLE_BUTTON`). The button takes
// the theme that matches the system appearance; everything else about it
// (height, shape, touch area, press feedback) is the app's own. On iOS this is
// the one bordered control in the app, and a button, not a card or a list
// (ui.md 1.6); on Android it is a filled button with no edge.
const LOGO = 20;

export type GoogleSignInButtonProps = {
  onPress: () => void;
  disabled?: boolean;
  layout?: Layout | undefined;
};

function GoogleLogo() {
  return (
    <View {...HIDDEN} style={{ width: LOGO, height: LOGO }}>
      <Svg width={LOGO} height={LOGO} viewBox="0 0 24 24">
        <Path
          fill={GOOGLE_BUTTON.logo.blue}
          d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.81z"
        />
        <Path
          fill={GOOGLE_BUTTON.logo.green}
          d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.76-2.11-6.7-4.94H1.3v3.1A12 12 0 0 0 12 24z"
        />
        <Path
          fill={GOOGLE_BUTTON.logo.yellow}
          d="M5.3 14.3A7.2 7.2 0 0 1 4.92 12c0-.8.14-1.57.38-2.3V6.6H1.3A12 12 0 0 0 0 12c0 1.94.46 3.77 1.3 5.4l4-3.1z"
        />
        <Path
          fill={GOOGLE_BUTTON.logo.red}
          d="M12 4.75c1.76 0 3.34.6 4.58 1.8l3.43-3.43C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.3 6.6l4 3.1C6.24 6.86 8.88 4.75 12 4.75z"
        />
      </Svg>
    </View>
  );
}

/**
 * iOS: the system Liquid Glass button (`glass`, large, a capsule) with
 * Google's "G" and the label, and no border: glass reads on the page in
 * both appearances and follows them itself (DR-15, `16acda6d`). Google's
 * guidelines allow the "G" on a neutral button of the platform's own style.
 */
function IosGoogleButton(props: r<GoogleSignInButtonProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  return (
    <NativeHost layout={props.layout} matchContents={{ vertical: true }}>
      <SwiftButton
        onPress={props.onPress}
        modifiers={[
          buttonStyle("glass"),
          controlSize("large"),
          disabledModifier(disabled),
          accessibilityLabel("Continue with Google"),
        ]}
      >
        <HStack spacing={10} modifiers={[frame({ maxWidth: Infinity })]}>
          <RNHostView matchContents>
            <GoogleLogo />
          </RNHostView>
          <SwiftText
            modifiers={[
              font({ textStyle: "headline" }),
              foregroundStyle(theme.tokens.foreground),
            ]}
          >
            Continue with Google
          </SwiftText>
        </HStack>
      </SwiftButton>
    </NativeHost>
  );
}

/**
 * "Continue with Google", in Google's own button styling. On iOS it is the
 * system glass button (`IosGoogleButton`). On Android it is as
 * tall as the bottom action's medium button (56 dp, ui.md 1.10), so the
 * welcome's sign-in reads as the page's one main action, fully rounded.
 */
export function GoogleSignInButton(props: r<GoogleSignInButtonProps>) {
  const theme = useTheme();
  if (theme.platform === "ios") return <IosGoogleButton {...props} />;
  const disabled = props.disabled === true;
  const height =
    theme.platform === "android" ? BOTTOM_ACTION.button : theme.size.button;
  const brand = GOOGLE_BUTTON[theme.scheme];
  // Android (DR-16, `1446c8dd`): a borderless filled button in the primary colour, like the page's other
  // primary buttons, near-black in light and near-white in dark; the "G" keeps its four colours, as on
  // Google's own dark button.
  const android = theme.platform === "android";
  const edge = android ? 0 : 1;
  return (
    <View
      style={[
        {
          borderRadius: height / 2,
          backgroundColor: android ? theme.tokens.primary : brand.fill,
          borderWidth: edge,
          borderColor: brand.edge,
          overflow: "hidden",
          opacity: disabled ? 0.5 : 1,
        },
        props.layout,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Continue with Google"
        accessibilityState={{ disabled }}
        disabled={disabled}
        hitSlop={hitSlopFor(theme, { height })}
        onPress={props.onPress}
        {...pressFeedback(theme, {
          height: height - 2 * edge,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
        })}
      >
        <GoogleLogo />
        <View style={{ flexShrink: 1 }}>
          <Text
            role="headline"
            tint={android ? theme.tokens.primaryForeground : brand.ink}
            numberOfLines={1}
          >
            Continue with Google
          </Text>
        </View>
      </Pressable>
    </View>
  );
}
