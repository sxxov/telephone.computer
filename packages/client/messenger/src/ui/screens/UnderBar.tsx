import type { ReactNode } from "react";
import { View } from "react-native";
import { useBarRoom } from "./header/barRoom";

/**
 * Pinned content at the top of a page whose bar is transparent (iOS): it
 * starts below the bar, as a list's first row does, instead of under the
 * clock and the bar's buttons. A control above a list (the gallery's
 * Media / Links / Docs) goes in it; the list under it needs no room of its
 * own. The bar's height is read as the lists read it (`useBarRoom`, an inline
 * title). Android's bar is a toolbar over a page that starts below it: no
 * room.
 */
export function UnderBar(props: r<{ children: ReactNode }>) {
  const { room } = useBarRoom(false, false);
  return <View style={{ paddingTop: room }}>{props.children}</View>;
}
