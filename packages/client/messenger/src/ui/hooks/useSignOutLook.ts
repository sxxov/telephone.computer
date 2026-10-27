import { platformText } from "../../lib/platform/text";
import type { TileTone } from "../identity/tones";
import type { ActionTone } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";

/** How the row that ends the session is drawn: its title and its tile. */
type SignOutLook = { tone: ActionTone; tile: TileTone };

/**
 * The one look of "Sign out" (AD0-98, decided in round 2), read by Settings
 * and by the List section page, so a page and the kit's sample of it never
 * disagree. iOS draws it in the destructive red, as Apple's account page
 * does, with its glyph red; Android in the primary tone with a neutral glyph,
 * as Google's account pages do. Sign out loses nothing, and on Android red is
 * left to the action that does ("Delete account"): two reds of different
 * weight read as equally dangerous.
 */
export function useSignOutLook(): SignOutLook {
  return platformText<SignOutLook>(
    {
      ios: { tone: "destructive", tile: "destructive" },
      android: { tone: "default", tile: "neutral" },
    },
    useTheme().platform,
  );
}
