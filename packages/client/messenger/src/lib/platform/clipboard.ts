import * as Sentry from "@sentry/react-native";
import { setStringAsync } from "expo-clipboard";

/** Puts a text on the clipboard; false when the system would not take it (reported, not thrown). */
export async function copyText(text: string): Promise<boolean> {
  try {
    return await setStringAsync(text);
  } catch (error) {
    Sentry.captureException(error);
    return false;
  }
}
