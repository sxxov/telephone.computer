import {
  Button as SwiftButton,
  HStack,
  RNHostView,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  background,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useQuietFill } from "../../controls/look";
import { GOOGLE_BUTTON } from "../../theme/tokens";
import { useTheme } from "../../theme/useTheme";
import { HIDDEN } from "../../primitives/a11y";
import { hitSlopFor } from "../../primitives/hit";
import type { Layout } from "../../primitives/placement";
import { pressFeedback } from "../../primitives/press";
import { NativeHost } from "../../primitives/NativeHost";
import { Text } from "../../primitives/Text";

// Google's sign-in button artwork: its four-colour "G" and a label. Everything
// else about it (height, shape, touch area, press feedback) is the app's own:
// on iOS the secondary large button's flat grey capsule, on Android a filled
// button; neither has an edge, a glass rim or a shadow (AD1-1).
const LOGO = 20;
/**
 * The share of the button's height Apple's own label is drawn at (measured on
 * the iOS 27 Simulator: a 22 pt medium label on the 52 pt button), which the
 * Google label takes so the two equal buttons read in one size (AD0-106).
 */
const APPLE_LABEL_SHARE = 0.43;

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
 * iOS: the secondary large button, a flat capsule in the surface's inset grey
 * (the fill of every quiet control, AD1-1) with Google's "G" and the label at
 * the Apple button's fixed size (it does not grow with the text, as the
 * system's Apple button does not). No glass, rim or shadow: the owner rejected
 * the rimmed glass twice (`16acda6d`, `1446c8dd`). Google's guidelines allow
 * the "G" on a neutral button of the platform's own style. While a sign-in
 * runs the button keeps this look and ignores a press (AD0-10): the two equal
 * buttons never turn into one dim and one lit.
 */
function IosGoogleButton(props: r<GoogleSignInButtonProps>) {
  const theme = useTheme();
  const quiet = useQuietFill(theme);
  const waiting = props.disabled === true;
  return (
    <NativeHost layout={props.layout} matchContents={{ vertical: true }}>
      <SwiftButton
        onPress={waiting ? () => undefined : props.onPress}
        modifiers={[
          buttonStyle("plain"),
          accessibilityLabel("Continue with Google"),
        ]}
      >
        <HStack
          spacing={GOOGLE_BUTTON.gap}
          modifiers={[
            frame({
              maxWidth: Infinity,
              minHeight: theme.size.control.button.large,
            }),
            background(quiet, shapes.capsule()),
          ]}
        >
          <RNHostView matchContents>
            <GoogleLogo />
          </RNHostView>
          {/* Apple's label size and weight, fixed as Apple's is: the two equal buttons keep one label size at every text size (AD0-106). */}
          <SwiftText
            modifiers={[
              font({
                size: Math.round(
                  theme.size.control.button.large * APPLE_LABEL_SHARE,
                ),
                weight: "medium",
              }),
              foregroundStyle(theme.color.text.primary),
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
 * "Continue with Google". On iOS it is the flat secondary capsule
 * (`IosGoogleButton`). On Android it is as
 * tall as the bottom action's medium button (56 dp, ui.md 1.10), so the
 * welcome's sign-in reads as the page's one main action, fully rounded.
 */
export function GoogleSignInButton(props: r<GoogleSignInButtonProps>) {
  const theme = useTheme();
  if (theme.platform === "ios") return <IosGoogleButton {...props} />;
  const disabled = props.disabled === true;
  const height = theme.size.control.button.large;
  // Android (DR-16, `1446c8dd`): a borderless filled button in the primary colour, like the page's other
  // primary buttons, near-black in light and near-white in dark; the "G" keeps its four colours, as on
  // Google's own dark button. It draws no edge at all (§0 R-9).
  return (
    <View
      style={[
        {
          borderRadius: height / 2,
          backgroundColor: theme.color.accent.fill,
          overflow: "hidden",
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
          height,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: GOOGLE_BUTTON.gap,
        })}
      >
        <GoogleLogo />
        <View style={{ flexShrink: 1 }}>
          <Text textStyle="rowTitle" strong tone="onAccent" lines={1}>
            Continue with Google
          </Text>
        </View>
      </Pressable>
    </View>
  );
}
