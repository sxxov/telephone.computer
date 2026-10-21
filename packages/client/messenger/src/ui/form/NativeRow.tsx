import { useContext } from "react";
import { ReadOnContext } from "../lists/readOn";
import { useTheme } from "../theme/useTheme";
import { AndroidContentRow } from "./ContentRowAndroid";
import { IosContentRow } from "./ContentRowIos";
import type { NativeRowProps } from "./contentRow";

/** The native row renderer of the platform: SwiftUI's on iOS, Compose's on Android. */
export function NativeRow(props: r<NativeRowProps>) {
  const readOn = useContext(ReadOnContext);
  const row =
    props.onAppear === undefined && readOn !== undefined
      ? { ...props, onAppear: readOn }
      : props;
  return useTheme().platform === "ios" ? (
    <IosContentRow {...row} />
  ) : (
    <AndroidContentRow {...row} />
  );
}
