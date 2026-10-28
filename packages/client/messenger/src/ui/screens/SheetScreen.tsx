import {
  Stack as Router,
  type NativeStackNavigationOptions as BarOptions,
} from "expo-router";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SheetHandle } from "../overlays/native/SheetHandle";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { useBarActions } from "../controls/BarActions";
import { ActionAreaScope } from "../controls/actionInset";
import { Surface } from "../primitives/Surface";
import { Text } from "../primitives/Text";
import { screenMargin } from "../theme/layout";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { pageColor } from "./surfaces";

export type SheetScreenProps = {
  /** Its heading, drawn on both platforms (R3-34). */
  title: string;
  /** The sheet's body: a `FormScreen` or a list, which scrolls itself and takes the modal pairs. */
  children: ReactNode;
  /**
   * The system Close in the sheet's bar on iOS (ui.md 3.8). Android's sheet
   * has no bar: its handle, a drag down and Back close it.
   */
  onClose?: () => void;
  action?: ActionAreaProps;
  /**
   * Android: the sheet is as tall as its content, so a sheet of a few rows has
   * no void under them; its route asks for the same (`useBar().sheetFit`). Only
   * for a body that scrolls nothing and holds nothing that fills the height.
   * iOS keeps its detents, and starts this body below the sheet's bar: the
   * bar is transparent and the system insets only what scrolls under it, so
   * a body that does not scroll would start under the Close and the title.
   */
  fit?: boolean;
};

/**
 * The sheet route's options: its title (in the sheet's own bar on iOS) on
 * the modal base. Android's form sheet has no bar: the extra large top
 * corners, and the title drawn under the handle.
 */
function sheetOptions(theme: r<Theme>, title: string): BarOptions {
  // The base is a theme role; the navigator only reads it.
  const page = pageColor(theme, "modal") as string;
  if (theme.platform === "ios")
    return { title, contentStyle: { backgroundColor: page } };
  return {
    title,
    headerShown: false,
    contentStyle: { backgroundColor: page },
    sheetCornerRadius: theme.radius.sheet,
  };
}

/** A sheet without a Close. */
const NO_ACTIONS = {} as const;

/**
 * Android: M3's drag handle (the native form sheet draws none), and the
 * sheet's title right under it in `heading` at the screen margin, with an
 * item's gap before the body: no room of its own between the handle and the
 * title (R3-33).
 */
function AndroidTop(props: r<{ title: string }>) {
  const theme = useTheme();
  const margins = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  );
  return (
    <>
      <SheetHandle />
      <View
        style={{
          paddingHorizontal: margins.title,
          paddingBottom: theme.layout.item,
        }}
      >
        <Text textStyle="heading" heading>
          {props.title}
        </Text>
      </View>
    </>
  );
}

/**
 * A route shown as a sheet (a native form sheet), on the modal surface
 * (`Surface level="base" context="modal"`): what it holds is in the modal
 * context, so its groups and
 * fields take the modal pairs and its page lifts a step in dark mode (§0
 * R-1). Its title shows on both platforms (R3-34): in the sheet's own bar on
 * iOS (under the system grabber, with the system Close when `onClose` is
 * given), and under M3's handle on Android. Its bottom action sits on the
 * sheet's base.
 */
export function SheetScreen(props: r<SheetScreenProps>) {
  const theme = useTheme();
  const close = useBarActions(
    props.onClose === undefined ? NO_ACTIONS : { close: props.onClose },
  );
  const ios = theme.platform === "ios";
  const fit = !ios && props.fit === true;
  // A sheet as tall as its content ends under the navigation bar: its content keeps clear of it.
  const bottom = useSafeAreaInsets().bottom;
  // The sheet's bar on iOS, as the sheet reports it (the card's own height, without the status bar it clears).
  const bar = useContext(HeaderHeightContext) ?? 0;
  const below = ios && props.fit === true ? bar : 0;
  return (
    <Surface level="base" context="modal" layout={fit ? {} : { flex: "fill" }}>
      <ActionAreaScope>
        <Router.Screen options={sheetOptions(theme, props.title)} />
        {ios && props.onClose !== undefined ? close : null}
        {ios ? null : <AndroidTop title={props.title} />}
        <View
          style={
            fit ? { paddingBottom: bottom } : { flex: 1, paddingTop: below }
          }
        >
          {props.children}
        </View>
        {props.action === undefined ? null : <ActionArea {...props.action} />}
      </ActionAreaScope>
    </Surface>
  );
}
