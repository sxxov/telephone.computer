import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  AvatarPage,
  BadgePage,
  BrandLogoPage,
  HeroIconPage,
  IconTilePage,
  NetworkBadgePage,
  SpaceIconPage,
} from "./pages";

/** The pages of `src/ui/identity` (UL-08's stub facades; UL-15 fills them). */
export const IDENTITY_PAGES: readonly CataloguePage[] = [
  entry("avatar", "Avatar", ["Avatar"], AvatarPage),
  entry("icon-tile", "Icon tile", ["IconTile"], IconTilePage),
  entry("hero-icon", "Hero icon", ["HeroIcon"], HeroIconPage),
  entry("badge", "Badge", ["Badge"], BadgePage),
  entry("network-badge", "Network badge", ["NetworkBadge"], NetworkBadgePage),
  entry("brand-logo", "Brand logo", ["BrandLogo"], BrandLogoPage),
  entry("space-icon", "Space icon", ["SpaceIcon"], SpaceIconPage),
];
