import { Box, Icon as ComposeIcon } from "@expo/ui/jetpack-compose";
import { clickable, semantics, size } from "@expo/ui/jetpack-compose/modifiers";
import type { ReactElement } from "react";
import type { ImageSourcePropType } from "react-native";
import { androidColor } from "../../components/nativeModifiers";
import { BAR_SYMBOL_SIZE } from "../../symbols";
import type { Theme } from "../../theme/theme";

/** A glyph on the bar's leading side: what a screen reader says, and what a press does. */
type LeadingGlyph = { label: string; onPress: () => void; disabled?: boolean };

/**
 * Android: a glyph on the bar's leading side (a page's own back, the close
 * preset) where the system's back sits. The toolbar lays its leading side
 * out from its content inset, which is where the system back draws its arrow
 * but a step in from the start of that arrow's target, so an icon button
 * there, with its glyph in the middle of its target, sat that step in from
 * the system back. The glyph is drawn at the start of its target instead: it
 * lines up with the system back's arrow, and its 48 dp target runs from the
 * arrow over the bar's height. Null until the symbol is drawn.
 */
export function androidLeadingGlyph(
  theme: r<Pick<Theme, "size" | "tokens">>,
  item: r<LeadingGlyph>,
  image: r<ImageSourcePropType> | null,
): ReactElement | null {
  if (image === null) return null;
  const { hit } = theme.size;
  const enabled = item.disabled !== true;
  return (
    <Box
      key={item.label}
      contentAlignment="centerStart"
      modifiers={[
        size(hit, hit),
        ...(enabled ? [clickable(item.onPress)] : []),
        semantics({ contentDescription: item.label }),
      ]}
    >
      <ComposeIcon
        // The bar's symbol, drawn once to a file; Compose only reads it.
        source={image as ImageSourcePropType}
        size={BAR_SYMBOL_SIZE}
        tint={androidColor(
          enabled ? theme.tokens.foreground : theme.tokens.disabledForeground,
        )}
      />
    </Box>
  );
}
