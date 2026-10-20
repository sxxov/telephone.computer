import {
  ExtendedFloatingActionButton,
  FloatingActionButton,
  Icon as ComposeIcon,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import type { IconName } from "../icons";
import { useNativeSymbol } from "../symbols";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { androidColor } from "./nativeModifiers";
import { NativeHost } from "./NativeHost";

/** The FAB's glyph. */
const GLYPH = 24;

export type FabProps = {
  icon: IconName;
  /** What it does; a screen reader says it, and the extended FAB shows it. */
  label: string;
  /** The extended FAB, with its label beside the glyph. */
  extended?: boolean;
  onPress: () => void;
  /** Where it floats: the screen places it, bottom end, 16 dp in. */
  layout?: Layout | undefined;
};

/**
 * Material 3's floating action button on Android: the large-cornered (16 dp)
 * primary container with its glyph, or the extended FAB with its label, and
 * M3's level 3 shadow. ui.md 3.12 keeps the FAB off today's screens; it is in
 * the kit for a screen whose main action is creation. iOS has no FAB, so it
 * draws nothing there: an iOS screen puts the action in its toolbar.
 *
 * @deprecated Replaced by the kit's `IconButton` with `emphasis="primary"`, or a bar action (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function Fab(props: r<FabProps>) {
  const theme = useTheme();
  const glyph = useNativeSymbol(props.icon, GLYPH, "primaryForeground");
  if (theme.platform === "ios") return null;
  const icon =
    glyph.android === null ? null : (
      // The container is the app's own colour, which Material cannot pair with a content colour, so the glyph is tinted here.
      <ComposeIcon
        source={glyph.android}
        size={GLYPH}
        tint={theme.tokens.primaryForeground}
      />
    );
  const modifiers = [semantics({ contentDescription: props.label })];
  return (
    <NativeHost layout={props.layout} matchContents>
      {props.extended === true ? (
        <ExtendedFloatingActionButton
          onClick={props.onPress}
          containerColor={theme.tokens.primary}
          expanded
          modifiers={modifiers}
        >
          <ExtendedFloatingActionButton.Icon>
            {icon}
          </ExtendedFloatingActionButton.Icon>
          <ExtendedFloatingActionButton.Text>
            <ComposeText color={androidColor(theme.tokens.primaryForeground)}>
              {props.label}
            </ComposeText>
          </ExtendedFloatingActionButton.Text>
        </ExtendedFloatingActionButton>
      ) : (
        <FloatingActionButton
          onClick={props.onPress}
          containerColor={theme.tokens.primary}
          modifiers={modifiers}
        >
          <FloatingActionButton.Icon>{icon}</FloatingActionButton.Icon>
        </FloatingActionButton>
      )}
    </NativeHost>
  );
}
