import {
  AppleAuthenticationButton,
  AppleAuthenticationButtonStyle,
  AppleAuthenticationButtonType,
} from "expo-apple-authentication";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";

export type AppleSignInButtonProps = {
  onPress: () => void;
  /** A sign-in is under way; the button stops answering and dims. */
  disabled?: boolean;
  layout?: Layout | undefined;
};

/** Dimmed while a sign-in is under way. */
const BUSY_OPACITY = 0.5;

/**
 * "Continue with Apple", in Apple's own artwork (the system's sign-in button:
 * black, with the Apple mark), as Apple's guidelines ask. It reads the same
 * for people who are new and for those coming back (C126). iOS only: Android
 * has no Sign in with Apple, so a screen shows it only where the phone has it.
 */
export function AppleSignInButton(props: r<AppleSignInButtonProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  return (
    <AppleAuthenticationButton
      buttonType={AppleAuthenticationButtonType.CONTINUE}
      buttonStyle={AppleAuthenticationButtonStyle.BLACK}
      cornerRadius={theme.size.button / 2}
      onPress={disabled ? () => undefined : props.onPress}
      style={[
        { height: theme.size.button, opacity: disabled ? BUSY_OPACITY : 1 },
        props.layout,
      ]}
    />
  );
}
