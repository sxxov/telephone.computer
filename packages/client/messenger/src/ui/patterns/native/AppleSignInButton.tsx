import {
  AppleAuthenticationButton,
  AppleAuthenticationButtonStyle,
  AppleAuthenticationButtonType,
} from "expo-apple-authentication";
import { useTheme } from "../../theme/useTheme";
import type { Layout } from "../../primitives/placement";

export type AppleSignInButtonProps = {
  onPress: () => void;
  /** A sign-in is under way; the button stops answering and dims. */
  disabled?: boolean;
  layout?: Layout | undefined;
};

/** Dimmed while a sign-in is under way. */
const BUSY_OPACITY = 0.5;

/**
 * "Continue with Apple", in Apple's own artwork (the system's sign-in button
 * with the Apple mark), as Apple's guidelines ask: black on the light page and
 * white on the dark one, so it never disappears into the page (DR-15,
 * `bfa627b1`). The system draws the style once, so a change of appearance
 * draws a new button. It reads the same
 * for people who are new and for those coming back (C126). iOS only: Android
 * has no Sign in with Apple, so a screen shows it only where the phone has it.
 */
export function AppleSignInButton(props: r<AppleSignInButtonProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  const style =
    theme.scheme === "dark"
      ? AppleAuthenticationButtonStyle.WHITE
      : AppleAuthenticationButtonStyle.BLACK;
  return (
    <AppleAuthenticationButton
      key={theme.scheme}
      buttonType={AppleAuthenticationButtonType.CONTINUE}
      buttonStyle={style}
      cornerRadius={theme.size.control.button.large / 2}
      onPress={disabled ? () => undefined : props.onPress}
      style={[
        {
          height: theme.size.control.button.large,
          opacity: disabled ? BUSY_OPACITY : 1,
        },
        props.layout,
      ]}
    />
  );
}
