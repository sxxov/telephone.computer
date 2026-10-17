import type { NativeStackNavigationOptions } from "expo-router";
import type { ChatRoute } from "./routes";

/**
 * How the reply sheet's route is presented over the conversation (ui.md 3.4,
 * C132): the platform's own sheet at half the screen, with a grabber, which
 * the person can drag up to the full height for the refine prompt. The half
 * detent is not dimmed, so the timeline stays usable behind it (a dim would
 * block its touches). The sheet draws its own bar-less surface: iOS 26's
 * glass shows through a transparent screen, Android's screen fills itself. The
 * route holds all of it in one place; the screen only fills the sheet.
 */
export const REPLY_SHEET: NativeStackNavigationOptions = {
  headerShown: false,
  presentation: "formSheet",
  sheetAllowedDetents: [0.5, 1],
  sheetLargestUndimmedDetentIndex: 0,
  sheetGrabberVisible: true,
  contentStyle: { backgroundColor: "transparent" },
};

/** The route of the reply sheet over a chat; which message it is for is the sheet's state. */
export function replySheetRoute(chat: r<ChatRoute>) {
  return {
    pathname: "/reply-sheet",
    params: { chatKey: chat.chatKey, network: chat.network },
  };
}

/** The half detent, as a share of the screen's height. */
const HALF = 0.5;

/**
 * How far up from the screen's bottom the sheet reaches at its half detent:
 * what the timeline pads below its content and lifts a message above, so the
 * message sits just over the sheet's top edge.
 */
export function halfSheetHeight(screen: r<{ height: number }>): number {
  return Math.round(screen.height * HALF);
}
