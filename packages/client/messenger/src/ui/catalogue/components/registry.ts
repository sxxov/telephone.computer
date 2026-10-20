import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  FabPage,
  GlassIconButtonPage,
  PillButtonPage,
  PrimaryButtonPage,
  RowActionPage,
  SecondaryButtonPage,
} from "./buttons";
import {
  ButtonGroupPage,
  CheckboxPage,
  LetterIndexPage,
  OverflowMenuPage,
  PageDotsPage,
  RadioPage,
  SearchFieldPage,
  SegmentedControlPage,
  SelectMarkPage,
  SelectMenuPage,
  StepProgressPage,
  TabCarouselPage,
} from "./choices";
import {
  ActivityLabelPage,
  BottomSheetPage,
  ConfirmDialogPage,
  LoadingPage,
  ProgressBarPage,
  SnackbarPage,
} from "./feedback";
import {
  AvatarPage,
  BadgePage,
  BrandLogoPage,
  LogoPage,
  NetworkBadgePage,
  RemovableAvatarPage,
} from "./identity";
import {
  ChipPage,
  ExpressiveShapePage,
  IconPage,
  IconPickerPage,
  IconTilePage,
  SparklePage,
  SpaceIconPage,
} from "./marks";
import {
  ListSegmentPage,
  PlainRowPage,
  SectionHeaderPage,
  TextPage,
  ToggleRowPage,
} from "./rows";
import {
  AppleSignInButtonPage,
  BottomActionPage,
  BottomDockPage,
  ConcentricCornersPage,
  FadeOutPage,
  GlassSurfacePage,
  GoogleSignInButtonPage,
} from "./surfaces";

/**
 * The pages of `src/ui/components`. `covers` names the exports a page draws,
 * the renderers a facade chooses between included. `NativeHost` has no page:
 * it is the host every native control sits in, and the coverage test's
 * allowlist says so. A component whose name a UI library folder now owns
 * (`Text`, `Chip`) keeps its page under `components-<name>` until UL-30
 * removes it, so `ui-catalogue/<name>` is the library's page.
 */
export const COMPONENT_PAGES: readonly CataloguePage[] = [
  entry(
    "primary-button",
    "Primary button",
    ["PrimaryButton", "PrimarySwiftButton"],
    PrimaryButtonPage,
  ),
  entry(
    "secondary-button",
    "Secondary button",
    ["SecondaryButton", "SecondarySwiftButton"],
    SecondaryButtonPage,
  ),
  entry("pill-button", "Pill button", ["PillButton"], PillButtonPage),
  entry(
    "glass-icon-button",
    "Glass icon button",
    ["GlassIconButton"],
    GlassIconButtonPage,
  ),
  entry("fab", "Floating action button", ["Fab"], FabPage),
  entry("row-action", "Row action", ["RowAction"], RowActionPage),
  entry("button-group", "Button group", ["ButtonGroup"], ButtonGroupPage),
  entry(
    "components-segmented-control",
    "Segmented control",
    ["SegmentedControl"],
    SegmentedControlPage,
  ),
  entry("select-mark", "Select mark", ["SelectMark"], SelectMarkPage),
  entry("checkbox", "Checkbox", ["Checkbox"], CheckboxPage),
  entry("radio", "Radio", ["Radio"], RadioPage),
  entry("select-menu", "Select menu", ["SelectMenu"], SelectMenuPage),
  entry(
    "overflow-menu",
    "Overflow menu",
    ["OverflowMenu", "ExpressiveMenuItems"],
    OverflowMenuPage,
  ),
  entry("tab-carousel", "Tab carousel", ["TabCarousel"], TabCarouselPage),
  entry("components-page-dots", "Page dots", ["PageDots"], PageDotsPage),
  entry(
    "components-step-progress",
    "Step progress",
    ["StepProgress"],
    StepProgressPage,
  ),
  entry(
    "components-search-field",
    "Search field",
    ["SearchField"],
    SearchFieldPage,
  ),
  entry(
    "components-letter-index",
    "Letter index",
    ["LetterIndex"],
    LetterIndexPage,
  ),
  entry("components-avatar", "Avatar", ["Avatar", "ShapeCutout"], AvatarPage),
  entry(
    "removable-avatar",
    "Removable avatar",
    ["RemovableAvatar"],
    RemovableAvatarPage,
  ),
  entry("components-badge", "Badge", ["Badge"], BadgePage),
  entry(
    "components-network-badge",
    "Network badge",
    ["NetworkBadge"],
    NetworkBadgePage,
  ),
  entry("components-brand-logo", "Brand logo", ["BrandLogo"], BrandLogoPage),
  entry("logo", "Logo", ["Logo"], LogoPage),
  entry("components-icon", "Icon", ["Icon"], IconPage),
  entry("components-icon-tile", "Icon tile", ["IconTile"], IconTilePage),
  entry("components-space-icon", "Space icon", ["SpaceIcon"], SpaceIconPage),
  entry(
    "expressive-shape",
    "Expressive shape",
    ["ExpressiveShape"],
    ExpressiveShapePage,
  ),
  entry("sparkle", "Sparkle", ["Sparkle"], SparklePage),
  entry("components-chip", "Chip", ["Chip"], ChipPage),
  entry("icon-picker", "Icon picker", ["IconPicker"], IconPickerPage),
  entry(
    "plain-row",
    "Plain row",
    ["PlainRow", "RowGap", "RowDivider"],
    PlainRowPage,
  ),
  entry("list-segment", "List segment", ["ListSegment"], ListSegmentPage),
  entry("toggle-row", "Toggle row", ["ToggleRow"], ToggleRowPage),
  entry(
    "section-header",
    "Section header",
    ["SectionHeader"],
    SectionHeaderPage,
  ),
  entry("components-text", "Text", ["Text"], TextPage),
  entry("loading", "Loading", ["Loading"], LoadingPage),
  entry(
    "activity-label",
    "Activity label",
    ["ActivityLabel"],
    ActivityLabelPage,
  ),
  entry("progress-bar", "Progress bar", ["ProgressBar"], ProgressBarPage),
  entry("snackbar", "Snackbar", ["Snackbar"], SnackbarPage),
  entry(
    "bottom-sheet",
    "Bottom sheet",
    ["BottomSheet", "SheetHandle"],
    BottomSheetPage,
  ),
  entry(
    "confirm-dialog",
    "Confirm dialog",
    ["ConfirmDialog", "AndroidConfirm", "IosConfirm", "PromptAlert"],
    ConfirmDialogPage,
  ),
  entry(
    "glass-surface",
    "Glass surface",
    ["GlassSurface", "GlassGroup"],
    GlassSurfacePage,
  ),
  entry("fade-out", "Fade out", ["FadeOut"], FadeOutPage),
  entry(
    "bottom-action",
    "Bottom action",
    ["BottomAction", "ActionStack"],
    BottomActionPage,
    "screen",
  ),
  entry("bottom-dock", "Bottom dock", ["BottomDock"], BottomDockPage),
  entry(
    "apple-sign-in-button",
    "Apple sign-in button",
    ["AppleSignInButton"],
    AppleSignInButtonPage,
  ),
  entry(
    "google-sign-in-button",
    "Google sign-in button",
    ["GoogleSignInButton"],
    GoogleSignInButtonPage,
  ),
  entry("concentric-corners", "Concentric corners", [], ConcentricCornersPage),
];
