import { entry } from "../entry";
import type { CataloguePage } from "../types";
import { BoxPage, StackPage, SurfacePage, TouchablePage } from "./layoutPages";
import { GlassPlatePage } from "./glassPage";
import { IconsPage } from "./iconsPage";
import { IconPage, NativeTextPage, TextPage } from "./pages";

/** The pages of `src/ui/primitives`: every variant and state of each. */
export const PRIMITIVE_PAGES: readonly CataloguePage[] = [
  entry("text", "Text", ["Text"], TextPage),
  entry(
    "native-text",
    "Native text",
    ["NativeText", "NativeHost"],
    NativeTextPage,
  ),
  entry("icon", "Icon", ["Icon"], IconPage),
  entry("icons", "Icons", ["useGlyphBox", "Icon"], IconsPage),
  entry("surface", "Surface", ["Surface"], SurfacePage),
  entry("glass-plate", "Glass plate", ["GlassPlate"], GlassPlatePage),
  entry("box", "Box", ["Box"], BoxPage),
  entry("stack", "Stack", ["Stack"], StackPage),
  entry("touchable", "Touchable", ["Touchable"], TouchablePage),
];
