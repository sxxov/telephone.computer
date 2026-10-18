import { useTheme } from "../../../ui/theme/useTheme";
import type { PhoneNumberFieldProps } from "./phone-field";
import { AndroidPhoneField } from "./PhoneNumberFieldAndroid";
import { IosPhoneField } from "./PhoneNumberFieldIos";

/**
 * The WhatsApp number in one joined field (C137): the calling code with its
 * flag, which opens a searchable list of countries, then the number. Material
 * 3's outlined text field with the code as its leading content on Android; on
 * iOS a row of the form with the code's button before SwiftUI's text field.
 * The stage turns the pair into an E.164 number (`e164`).
 */
export function PhoneNumberField(props: r<PhoneNumberFieldProps>) {
  return useTheme().platform === "android" ? (
    <AndroidPhoneField {...props} />
  ) : (
    <IosPhoneField {...props} />
  );
}
