type Length = number | `${number}%`;

/**
 * Where a primitive sits, and nothing else: screens place primitives but never
 * restyle them, so colour, radius and type stay in the theme (C127).
 */
export type Layout = {
  position?: "absolute" | "relative";
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
  width?: Length;
  height?: Length;
  minWidth?: number;
  maxWidth?: Length;
  maxHeight?: Length;
  flex?: number;
  flexGrow?: number;
  flexShrink?: number;
  alignSelf?: "auto" | "flex-start" | "flex-end" | "center" | "stretch";
  margin?: number;
  marginTop?: number;
  marginRight?: number;
  marginBottom?: number;
  marginLeft?: number;
  marginHorizontal?: number;
  marginVertical?: number;
};
