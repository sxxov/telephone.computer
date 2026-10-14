import { focusManager, QueryClient } from "@tanstack/react-query";
import { AppState } from "react-native";
import { appStateFocus } from "./foreground";

// Focus follows AppState, so stale server data refetches on return to the
// foreground (M7); React Native has no window focus event of its own.
focusManager.setEventListener(appStateFocus(AppState));

/** The app's one query cache; native and API change events invalidate it. */
export const queryClient = new QueryClient();
