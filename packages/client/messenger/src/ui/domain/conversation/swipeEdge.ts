import { createContext } from "react";
import type { SharedValue } from "react-native-reanimated";

/**
 * Where the message being swiped begins within its row, for the Reply arrow to stand beside it (C151): an own message hugs the row's
 * right side, so its leading edge is the bubble's own; an incoming one begins at the row's left. The row's bubble tells it once it is
 * laid out; a row without one (Android, an incoming message) leaves it 0.
 */
export const SwipeEdgeContext = createContext<SharedValue<number> | null>(null);
