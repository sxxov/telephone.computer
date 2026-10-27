import { Row } from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  horizontalScroll,
  padding as composePadding,
  semantics,
} from "@expo/ui/jetpack-compose/modifiers";
import {
  Button as SwiftButton,
  GlassEffectContainer,
  HStack,
  Image,
  ScrollView,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  padding,
  scrollClipDisabled,
} from "@expo/ui/swift-ui/modifiers";
import { useWindowDimensions, View } from "react-native";
import { badgeCap } from "../../lib/format";
import { IconButtonView } from "../../../modules/material-expressive";
import { NativeHost } from "../primitives/NativeHost";
import { iosHitArea } from "../primitives/nativeModifiers";
import { ICONS, type IconName } from "../icons";
import { spaceOf } from "../primitives/layout";
import type { Theme } from "../theme/theme";
import { nativeFont } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { ComposeChipPart } from "./native/ChipAndroid";
import { pillFill, SwiftChipPart } from "./native/ChipIos";
import type { ChipLook } from "./chipLook";
import { useModuleIcon, useQuietFill } from "./look";

/** One pill of the bar. */
type ChipBarItem = {
  key: string;
  label: string;
  icon?: IconName;
  /** Unread items behind the pill, drawn after its label in a quieter tone ("Work 3"); zero draws none. */
  count?: number;
};

export type ChipBarProps = {
  items: readonly ChipBarItem[];
  /** The key of the chosen pill. */
  selected: string;
  onChange: (key: string) => void;
  /** The add button, drawn as the last pill: a round pill with a plus (§0 R-7). */
  add?: { label: string; onPress: () => void };
  /** Names the group for a screen reader: "Spaces". */
  accessibilityLabel: string;
};

/** A bar item as a filter pill: its count after its label, quieter than the name (AD0-38), and said as unread. */
function itemLook(
  item: r<ChipBarItem>,
  props: r<ChipBarProps>,
): ChipLook & { key: string } {
  const count = item.count ?? 0;
  return {
    key: item.key,
    label: item.label,
    count: count > 0 ? badgeCap(count) : undefined,
    icon: item.icon,
    selected: item.key === props.selected,
    tone: "default",
    onPress: () => props.onChange(item.key),
    onRemove: undefined,
    accessibilityLabel:
      count > 0 ? `${item.label}, ${badgeCap(count)} unread` : item.label,
  };
}

/**
 * iOS: the add button, last in the bar (AD0-23): a circle of the pills'
 * height in an unchosen pill's tinted glass, its plus 1em of the pills' words.
 */
function SwiftAddPill(props: r<{ add: NonNullable<ChipBarProps["add"]> }>) {
  const theme = useTheme();
  const quiet = useQuietFill(theme);
  const { add } = props;
  const side = theme.size.control.chip;
  return (
    <SwiftButton
      onPress={add.onPress}
      modifiers={[
        buttonStyle("plain"),
        accessibilityLabel(add.label),
        ...iosHitArea(theme.size.hit, add.onPress, true),
      ]}
    >
      <Image
        systemName={ICONS.add.ios}
        modifiers={[
          font(nativeFont("smallButton", "ios")),
          foregroundStyle(theme.color.text.primary),
          frame({ width: side, height: side }),
          ...pillFill(theme, false, quiet, "circle"),
        ]}
      />
    </SwiftButton>
  );
}

/**
 * iOS: one SwiftUI host, a horizontal scroll view of glass capsules in one
 * glass container, so neighbouring pills share the glass and the chosen one
 * moves between them; the scroll does not clip the glass at its edges.
 */
function IosChipBar(props: r<ChipBarProps & { margin: number }>) {
  const theme = useTheme();
  return (
    <NativeHost matchContents={{ vertical: true }}>
      <ScrollView
        axes="horizontal"
        showsIndicators={false}
        modifiers={[scrollClipDisabled()]}
      >
        <GlassEffectContainer spacing={theme.spacing[2]}>
          <HStack
            spacing={theme.spacing[2]}
            modifiers={[padding({ horizontal: props.margin })]}
          >
            {props.items.map((item: r<ChipBarItem>) => {
              const look = itemLook(item, props);
              return <SwiftChipPart key={look.key} look={look} />;
            })}
            {props.add === undefined ? null : <SwiftAddPill add={props.add} />}
          </HStack>
        </GlassEffectContainer>
      </ScrollView>
    </NativeHost>
  );
}

/**
 * Android: the add button, last in the row (AD0-23): Material's tonal icon
 * button, a circle of the chips' height in their quiet fill, no outline.
 */
function ComposeAddPill(
  props: r<{ add: NonNullable<ChipBarProps["add"]>; icon: string }>,
) {
  const theme = useTheme();
  const quiet = useQuietFill(theme);
  if (props.icon === "") return null;
  return (
    <IconButtonView
      icon={props.icon}
      description={props.add.label}
      variant="tonal"
      size="xsmall"
      containerColor={quiet}
      contentColor={theme.color.text.primary}
      onButtonPress={props.add.onPress}
    />
  );
}

/** Android: one Compose row of pill-shaped filter chips that scrolls sideways, the add button last. */
function AndroidChipBar(props: r<ChipBarProps & { margin: number }>) {
  const theme = useTheme();
  const plus = useModuleIcon("add", "iconButtonSmall");
  return (
    <NativeHost minHeight={theme.size.hit} matchContents={{ vertical: true }}>
      <Row
        horizontalArrangement={{ spacedBy: theme.spacing[2] }}
        verticalAlignment="center"
        modifiers={[
          // The row is as wide as the bar, so its pills start at its start and scroll inside it.
          fillMaxWidth(),
          horizontalScroll(),
          composePadding(props.margin, 0, props.margin, 0),
          semantics({ contentDescription: props.accessibilityLabel }),
        ]}
      >
        {props.items.map((item: r<ChipBarItem>) => {
          const look = itemLook(item, props);
          return <ComposeChipPart key={look.key} look={look} />;
        })}
        {props.add === undefined ? null : (
          <ComposeAddPill add={props.add} icon={plus} />
        )}
      </Row>
    </NativeHost>
  );
}

/** The side margin the bar's first pill lines up with; the row itself runs edge to edge. */
function useMargin(theme: r<Theme>): number {
  const { width } = useWindowDimensions();
  return spaceOf(theme, "screenMargin", width) ?? 0;
}

/**
 * Filters as a horizontally scrolling row of pills, the add button last
 * (§0 R-7): the chosen one in the accent, the rest quiet, counts after the
 * labels in a quieter tone. It runs edge to edge, its first pill at the screen margin. A
 * sideways drag on it scrolls it and is never the page's swipe between
 * filters: the row claims the drag first.
 */
export function ChipBar(props: r<ChipBarProps>) {
  const theme = useTheme();
  const margin = useMargin(theme);
  return (
    <View
      accessibilityLabel={props.accessibilityLabel}
      onMoveShouldSetResponder={() => true}
    >
      {theme.platform === "android" ? (
        <AndroidChipBar {...props} margin={margin} />
      ) : (
        <IosChipBar {...props} margin={margin} />
      )}
    </View>
  );
}
