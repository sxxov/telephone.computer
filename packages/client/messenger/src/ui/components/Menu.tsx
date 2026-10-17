import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { GlassSurface } from "./GlassSurface";
import { Icon } from "./Icon";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The check column's width, and the menu's. */
const CHECK_COLUMN = 20;
const MENU_WIDTH = 224;

// Written out readonly rather than as r<…>, which cannot wrap the generic key.
export type MenuProps<Key extends string> = {
  readonly visible: boolean;
  /** Names the menu for screen readers: "Sort by". */
  readonly label: string;
  readonly items: readonly { readonly key: Key; readonly label: string }[];
  /** The chosen item, marked with a check. */
  readonly selected: Key;
  readonly onSelect: (key: Key) => void;
  /** Closes the menu without choosing: touching outside it, or VoiceOver's escape. */
  readonly onClose: () => void;
  /** Where the menu's top right corner sits in the surface it covers. */
  readonly anchor: { readonly top: number; readonly right: number };
};

/** One choice: a check column, the label, and on iOS a hairline above it unless it is the first. */
function MenuRow(
  props: r<{
    label: string;
    selected: boolean;
    divided: boolean;
    onPress: () => void;
  }>,
) {
  const theme = useTheme();
  return (
    <View>
      {props.divided && theme.platform === "ios" && (
        <View
          {...HIDDEN}
          style={{
            position: "absolute",
            top: 0,
            left: theme.space.lg + CHECK_COLUMN + theme.space.sm,
            right: 0,
            height: 1,
            backgroundColor: theme.colors.separator,
          }}
        />
      )}
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={props.label}
        accessibilityState={{ checked: props.selected }}
        onPress={props.onPress}
        {...pressFeedback(
          theme,
          {
            minHeight: theme.size.hit,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.sm,
            paddingHorizontal: theme.space.lg,
          },
          { row: true },
        )}
      >
        <View style={{ width: CHECK_COLUMN, height: CHECK_COLUMN }}>
          {props.selected && (
            <Icon name="check" size={CHECK_COLUMN} color="tint" />
          )}
        </View>
        <Text role="body">{props.label}</Text>
      </Pressable>
    </View>
  );
}

/**
 * A pull-down menu: a glass popover on iOS, a Material menu on Android, with
 * one choice marked by a check. It covers the surface it is drawn in (an
 * invisible layer catches touches outside it), so draw it last in that
 * surface. Closing never needs a choice.
 */
export function Menu<Key extends string>(props: MenuProps<Key>) {
  const theme = useTheme();
  if (!props.visible) return null;
  return (
    <View
      onAccessibilityEscape={props.onClose}
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Close ${props.label} menu`}
        onPress={props.onClose}
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <GlassSurface
        tone="sheet"
        radius={theme.radius.card}
        layout={{
          position: "absolute",
          top: props.anchor.top,
          right: props.anchor.right,
          width: MENU_WIDTH,
        }}
      >
        <View
          accessibilityRole="menu"
          accessibilityLabel={props.label}
          style={{ paddingVertical: theme.space.xs }}
        >
          {props.items.map(
            (
              item: { readonly key: Key; readonly label: string },
              index: number,
            ) => (
              <MenuRow
                key={item.key}
                label={item.label}
                selected={item.key === props.selected}
                divided={index > 0}
                onPress={() => props.onSelect(item.key)}
              />
            ),
          )}
        </View>
      </GlassSurface>
    </View>
  );
}
