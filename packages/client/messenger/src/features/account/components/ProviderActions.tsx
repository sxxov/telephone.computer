import type { AuthProvider } from "@common/contracts/http/auth";
import {
  appleSignInAvailable,
  googleSignInAvailable,
} from "../../../auth/native-providers";
import { Action, Status } from "./Form";

/**
 * The providers a screen offers (C126): Sign in with Apple on iOS only, and
 * Sign in with Google where the build carries its client ids. The final UI
 * replaces these with the providers' own buttons.
 */
export function ProviderActions({
  verb,
  disabled,
  onPress,
}: r<{
  verb: "Sign in" | "Confirm";
  disabled: boolean;
  onPress: (provider: AuthProvider) => void;
}>) {
  return (
    <>
      {appleSignInAvailable && (
        <Action
          label={`${verb} with Apple`}
          disabled={disabled}
          onPress={() => onPress("apple")}
        />
      )}
      {googleSignInAvailable ? (
        <Action
          label={`${verb} with Google`}
          disabled={disabled}
          onPress={() => onPress("google")}
        />
      ) : (
        <Status text="Google is not available in this build." />
      )}
    </>
  );
}
