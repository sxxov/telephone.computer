import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { hitSlopFor } from "./hit";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

// Google's sign-in button artwork: its four-colour "G", a thin edge and a
// label, in Google's two published themes: a white button with a dark label,
// and a dark one with a pale label. These are Google's brand colours, not the
// app's, so they are not tokens, and the button takes the theme that matches
// the system appearance; everything else about it (height, shape, touch area,
// press feedback) is the app's own. This is the one bordered control in the
// app, and a button, not a card or a list (ui.md 1.6).
const GOOGLE = {
  light: { fill: "#FFFFFF", ink: "#1F1F1F", edge: "#747775" },
  dark: { fill: "#131314", ink: "#E3E3E3", edge: "#8E918F" },
} as const;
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
          fill="#4285F4"
          d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.81z"
        />
        <Path
          fill="#34A853"
          d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.76-2.11-6.7-4.94H1.3v3.1A12 12 0 0 0 12 24z"
        />
        <Path
          fill="#FBBC05"
          d="M5.3 14.3A7.2 7.2 0 0 1 4.92 12c0-.8.14-1.57.38-2.3V6.6H1.3A12 12 0 0 0 0 12c0 1.94.46 3.77 1.3 5.4l4-3.1z"
        />
        <Path
          fill="#EA4335"
          d="M12 4.75c1.76 0 3.34.6 4.58 1.8l3.43-3.43C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.3 6.6l4 3.1C6.24 6.86 8.88 4.75 12 4.75z"
        />
      </Svg>
    </View>
  );
}

/** "Continue with Google", in Google's own button styling. */
export function GoogleSignInButton(props: r<GoogleSignInButtonProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  const height = theme.size.button;
  const brand = GOOGLE[theme.scheme];
  return (
    <View
      style={[
        {
          borderRadius: height / 2,
          backgroundColor: brand.fill,
          borderWidth: 1,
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
          height: height - 2,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
        })}
      >
        <GoogleLogo />
        <View style={{ flexShrink: 1 }}>
          <Text role="headline" tint={brand.ink} numberOfLines={1}>
            Continue with Google
          </Text>
        </View>
      </Pressable>
    </View>
  );
}
