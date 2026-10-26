import type { ReactNode } from "react";
import { type ColorValue, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import type { ShapeRole } from "../../theme/expressive";
import { SHAPE_OF } from "../../theme/expressive";
import { HIDDEN } from "../../primitives/a11y";
import { SHAPE_PATHS, type ShapeName } from "./shapeArt";

/** The box the shape art is drawn in. */
const ART = 100;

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
  /** What sits on the shape, centred on its box: a glyph, initials. */
  children?: ReactNode;
};

/**
 * One of Material 3 Expressive's shapes (`MaterialShapes`: cookies, clovers,
 * the soft burst), filled, with its content centred on it. The geometry is the
 * official one (`shapeArt.ts`), so it matches a Compose view clipped to the
 * same shape. It is decoration: what it holds says what it is.
 */
export function ExpressiveShape(props: r<ExpressiveShapeProps>) {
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
        <Path d={SHAPE_PATHS[shapeName(props.shape)]} fill={props.fill} />
      </Svg>
      {props.children}
    </View>
  );
}

/**
 * The page colour around a shape, drawn over a square photo so the photo shows
 * through the shape alone: React Native cannot clip a view to a path, so the
 * corners outside the shape are covered in the colour behind them.
 */
export function ShapeCutout(
  props: r<{ shape: ShapeChoice; size: number; around: ColorValue }>,
) {
  const outside = `M0 0H${ART}V${ART}H0Z${SHAPE_PATHS[shapeName(props.shape)]}`;
  return (
    <Svg
      {...HIDDEN}
      width={props.size}
      height={props.size}
      viewBox={`0 0 ${ART} ${ART}`}
      style={StyleSheet.absoluteFill}
    >
      <Path d={outside} fill={props.around} fillRule="evenodd" />
    </Svg>
  );
}
