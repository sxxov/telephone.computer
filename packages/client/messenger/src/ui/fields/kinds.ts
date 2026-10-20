/** What a text field takes, which sets its keyboard, capitals and autofill hint. */
export type TextFieldKind =
  "text" | "name" | "email" | "phone" | "number" | "code";

/**
 * What each kind asks the keyboard and the autofill for, on each platform:
 * SwiftUI's keyboard type, capitals and text content type on iOS; Compose's
 * keyboard options and the autofill content type on Android.
 */
export const KINDS = {
  text: {
    ios: { capitalization: "sentences", keyboard: "default", content: null },
    android: { capitalization: "sentences", keyboard: "text", content: null },
  },
  name: {
    ios: { capitalization: "words", keyboard: "default", content: "name" },
    android: { capitalization: "words", keyboard: "text", content: "name" },
  },
  email: {
    ios: {
      capitalization: "never",
      keyboard: "email-address",
      content: "emailAddress",
    },
    android: {
      capitalization: "none",
      keyboard: "email",
      content: "emailAddress",
    },
  },
  phone: {
    ios: {
      capitalization: "never",
      keyboard: "phone-pad",
      content: "telephoneNumber",
    },
    android: {
      capitalization: "none",
      keyboard: "phone",
      content: "tel-national",
    },
  },
  number: {
    ios: { capitalization: "never", keyboard: "numeric", content: null },
    android: { capitalization: "none", keyboard: "number", content: null },
  },
  code: {
    ios: {
      capitalization: "never",
      keyboard: "numeric",
      content: "oneTimeCode",
    },
    android: {
      capitalization: "none",
      keyboard: "number",
      content: "smsOTPCode",
    },
  },
} as const;
