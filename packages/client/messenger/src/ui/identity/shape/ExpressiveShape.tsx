import type { ReactNode } from "react";
import { type ColorValue, StyleSheet, View } from "react-native";
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Mask,
  Path,
  Rect,
} from "react-native-svg";
import type { ShapeRole } from "../../theme/expressive";
import { SHAPE_OF } from "../../theme/expressive";
import { HIDDEN } from "../../primitives/a11y";
import type { Cut } from "../cutout";
import { SHAPE_PATHS, type ShapeName } from "./shapeArt";

/** The box the shape art is drawn in. */
export const ART = 100;

/** The id of the mask `Cutout` defines inside an SVG: each SVG has its own ids. */
const CUTOUT = "cutout";

/** The ids of the shape's clip and of the mask of its holes that `Holes` defines. */
export const CLIP = "clip";
export const HOLES = "holes";

/** A shape by its name, or by what it shows (ui.md 1.10). */
export type ShapeChoice = ShapeName | { role: ShapeRole };

export function shapeName(choice: r<ShapeChoice>): ShapeName {
  return typeof choice === "string" ? choice : SHAPE_OF[choice.role];
}

export type ExpressiveShapeProps = {
  shape: ShapeChoice;
  /** The drawn size, in dp or points; shapes are square and never stretched. */
  size: number;
  /** The shape's fill. */
  fill: ColorValue;
  /** Circles cut out of the shape, in `size` units from its top left corner: where a corner mark sits. */
  cuts?: readonly Cut[];
  /** What sits on the shape, centred on its box: a glyph, initials. */
  children?: ReactNode;
};

/**
 * What a photo is drawn through: the shape's own path as a clip, which is
 * exact at the box's edges, and, when circles are cut out of it, a mask that
 * is white except in them. A mask of the whole shape left a line of the photo
 * down the box's sides on Android, where the mask's bitmap falls a fraction of
 * a pixel short of the image.
 */
export function Holes(
  props: r<{ shape: ShapeName; size: number; cuts: readonly Cut[] }>,
) {
  const scale = ART / props.size;
  return (
    <>
      <ClipPath id={CLIP}>
        <Path d={SHAPE_PATHS[props.shape]} />
      </ClipPath>
      {props.cuts.length === 0 ? null : (
        <Mask
          id={HOLES}
          x="0"
          y="0"
          width={ART}
          height={ART}
          maskUnits="userSpaceOnUse"
          maskContentUnits="userSpaceOnUse"
        >
          <Rect x="0" y="0" width={ART} height={ART} fill="white" />
          {props.cuts.map((cut: r<Cut>, index: number) => (
            <Circle
              key={index}
              cx={cut.x * scale}
              cy={cut.y * scale}
              r={cut.r * scale}
              fill="black"
            />
          ))}
        </Mask>
      )}
    </>
  );
}

/**
 * The mask of a shape with circles cut out of it (`cuts`, in `size` units):
 * white where the shape is, black in each cut. A shape drawn through it leaves
 * the cuts transparent, so nothing is painted in the colour behind it.
 */
function Cutout(
  props: r<{ shape: ShapeName; size: number; cuts: readonly Cut[] }>,
) {
  const scale = ART / props.size;
  return (
    <Mask
      id={CUTOUT}
      x="0"
      y="0"
      width={ART}
      height={ART}
      maskUnits="userSpaceOnUse"
      maskContentUnits="userSpaceOnUse"
    >
      <Path d={SHAPE_PATHS[props.shape]} fill="white" />
      {props.cuts.map((cut: r<Cut>, index: number) => (
        <Circle
          key={index}
          cx={cut.x * scale}
          cy={cut.y * scale}
          r={cut.r * scale}
          fill="black"
        />
      ))}
    </Mask>
  );
}

/**
 * One of Material 3 Expressive's shapes (`MaterialShapes`: cookies, clovers,
 * the soft burst), filled, with its content centred on it. The geometry is the
 * official one (`shapeArt.ts`), so it matches a Compose view clipped to the
 * same shape. It is decoration: what it holds says what it is.
 */
export function ExpressiveShape(props: r<ExpressiveShapeProps>) {
  const cuts = props.cuts ?? [];
  const shape = shapeName(props.shape);
  return (
    <View
      {...HIDDEN}
      style={{
        width: props.size,
        height: props.size,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Svg
        width={props.size}
        height={props.size}
        viewBox={`0 0 ${ART} ${ART}`}
        style={StyleSheet.absoluteFill}
      >
        {cuts.length === 0 ? null : (
          <Defs>
            <Cutout shape={shape} size={props.size} cuts={cuts} />
          </Defs>
        )}
        <Path
          d={SHAPE_PATHS[shape]}
          fill={props.fill}
          {...(cuts.length === 0 ? {} : { mask: `url(#${CUTOUT})` })}
        />
      </Svg>
      {props.children}
    </View>
  );
}
