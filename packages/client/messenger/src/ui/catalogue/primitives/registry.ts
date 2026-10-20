import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  BoxPage,
  IconPage,
  NativeTextPage,
  StackPage,
  SurfacePage,
  TextPage,
  TouchablePage,
} from "./pages";

/** The pages of `src/ui/primitives` (UL-08's stub facades; UL-10 fills them). */
export const PRIMITIVE_PAGES: readonly CataloguePage[] = [
  entry("text", "Text", ["Text"], TextPage),
  entry("native-text", "Native text", ["NativeText"], NativeTextPage),
  entry("icon", "Icon", ["Icon"], IconPage),
  entry("surface", "Surface", ["Surface"], SurfacePage),
  entry("box", "Box", ["Box"], BoxPage),
  entry("stack", "Stack", ["Stack"], StackPage),
  entry("touchable", "Touchable", ["Touchable"], TouchablePage),
];
