import { Animated } from "react-native";
import { SpinnerView } from "../../feedback/Spinner";
import { rowMetrics } from "../../theme/rows";
import { useTheme } from "../../theme/useTheme";
import type { NativeSkeletonShape } from "./SkeletonRow";
import { useFormSurface } from "./level";

/**
 * The loader row of a group whose count is not known (a first-ever read: no row count remembered, so no placeholder stands
 * for a row that may not exist), drawn over the row's own box like a skeleton (`RevealSlot`): a spinner with the words
 * that say what is read, on the group's raised fill so it hides the row under it whole, at the height the group's real
 * rows have (the row under it is the shape's own placeholder). It comes up by the loader's rule (not before the wait has
 * lasted 300 ms), and when the first row or the failed row arrives under it, it fades out over them (`opacity`).
 */
export function LoaderRowCover(
  props: r<{
    shape: NativeSkeletonShape;
    label: string;
    opacity: Animated.Value;
  }>,
) {
  const theme = useTheme();
  const { raised } = useFormSurface();
  const { shape } = props;
  const metrics = rowMetrics(
    theme,
    "setting",
    {
      lines: shape.subtitle === true ? 2 : 1,
      leading: shape.leading === "avatar" ? "avatar" : "tile",
    },
    0,
  );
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
      <SpinnerView label={props.label} />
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
