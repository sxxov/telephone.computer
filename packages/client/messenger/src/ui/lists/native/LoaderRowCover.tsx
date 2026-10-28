import { useEffect, useRef } from "react";
import { Animated } from "react-native";
import { SpinnerView } from "../../feedback/Spinner";
import { MOTION_ROLES } from "../../theme/motion";
import { rowMetrics } from "../../theme/rows";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import type { NativeSkeletonShape } from "./SkeletonRow";
import { useFormSurface } from "./level";

/** The row metrics of a slot's row: the shape's own lines and leading. */
function slotMetrics(theme: r<Theme>, shape: r<NativeSkeletonShape>) {
  return rowMetrics(
    theme,
    "setting",
    {
      lines: shape.subtitle === true ? 2 : 1,
      leading: shape.leading === "avatar" ? "avatar" : "tile",
    },
    0,
  );
}

/**
 * The list's own vertical insets of a row on iOS, measured on the Simulator: a two-line row of the setting role (60 pt) holds
 * 40 pt of content (a failure row set with 44 stood 3.7 pt taller than its slot).
 */
const IOS_ROW_INSETS = 20;

/**
 * The least height of a row that takes a slot's place (the failure row): the height of the shape's own row, so the swap moves
 * nothing under it. On iOS the number is the row's content, inside the list's own insets, so the insets come off.
 */
export function slotHeight(
  theme: r<Theme>,
  shape: r<NativeSkeletonShape>,
): number {
  const { minHeight } = slotMetrics(theme, shape);
  return theme.platform === "ios" ? minHeight - IOS_ROW_INSETS : minHeight;
}

/**
 * The loader row of a group whose count is not known (a first-ever read: no row count remembered, so no placeholder stands
 * for a row that may not exist): the slot is held from the group's first frame, drawn over the row's own box like a skeleton
 * (`RevealSlot`) on the group's raised fill, which hides the row under it whole, at the height the group's real rows have
 * (the row under it is the shape's own placeholder). Only its content, a spinner with the words that say what is read,
 * waits: it fades in once the wait has lasted 300 ms (`up`, the loader's rule). When the first row or the failed row arrives
 * under it, the cover fades out over them (`opacity`).
 */
export function LoaderRowCover(
  props: r<{
    shape: NativeSkeletonShape;
    label: string;
    /** The cover's own opacity: 1 until it gives way to the rows. */
    opacity: Animated.Value;
    /** The loader's rule has let the indicator and words up. */
    up: boolean;
  }>,
) {
  const theme = useTheme();
  const { raised } = useFormSurface();
  const metrics = slotMetrics(theme, props.shape);
  const content = useRef(new Animated.Value(0)).current;
  // Once up, the words stay for as long as the cover does, so they fade out with it over the row that arrives (never a blank slot between).
  const shown = useRef(false);
  if (props.up) shown.current = true;
  useEffect(() => {
    if (!props.up) return undefined;
    const fade = Animated.timing(content, {
      toValue: 1,
      duration: MOTION_ROLES.loading.reveal,
      useNativeDriver: true,
    });
    fade.start();
    return () => fade.stop();
  }, [props.up, content]);
  return (
    // One offscreen layer, composited at the fade's opacity, as a skeleton's cover is.
    <Animated.View
      needsOffscreenAlphaCompositing
      style={{
        flexGrow: 1,
        justifyContent: "center",
        backgroundColor: raised,
        opacity: props.opacity,
        // Android lays the cover out at the row's own height; an iOS cover is given the row's box.
        minHeight: theme.platform === "android" ? metrics.minHeight : undefined,
      }}
    >
      {shown.current && (
        <Animated.View style={{ opacity: content }}>
          <SpinnerView label={props.label} />
        </Animated.View>
      )}
    </Animated.View>
  );
}

/**
 * The shape of the row under the loader: the row's own parts without its trailing end (a button's glass is drawn by the system
 * above a hosted cover, so the Revoke capsule's rim showed through the loader; a row without it is as tall at the text sizes
 * where the button sits beside the words).
 */
export function withoutEnd(shape: r<NativeSkeletonShape>): NativeSkeletonShape {
  const { trailing: _end, button: _button, ...rest } = shape;
  return rest;
}
