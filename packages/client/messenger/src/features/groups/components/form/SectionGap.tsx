import { Column } from "@expo/ui/jetpack-compose";
import { padding } from "@expo/ui/jetpack-compose/modifiers";
import { useTheme } from "../../../../ui/theme/useTheme";

/**
 * The room above a native form section that has no title, on Android: the kit's list puts its items 2 dp apart,
 * so two untitled sections read as one card (the owner's "spacing" comments on New Space and the Space). A titled
 * section has this room in its header already; iOS's inset grouped form spaces its sections itself, so nothing is
 * drawn there. A candidate for the kit's `FormSection` (DR-08).
 */
export function SectionGap() {
  const theme = useTheme();
  if (theme.platform === "ios") return null;
  return <Column modifiers={[padding(0, theme.space.lg - 2, 0, 0)]} />;
}
