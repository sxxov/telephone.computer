import {
  Button,
  HStack,
  Image,
  ProgressView,
  RNHostView,
  Spacer,
  Text,
  Toggle,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityAddTraits,
  accessibilityElement,
  accessibilityLabel,
  badge,
  buttonStyle,
  contentShape,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  listRowBackground,
  onAppear,
  progressViewStyle,
  shapes,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import { iosHitArea } from "../components/nativeModifiers";
import { ICONS } from "../icons";
import { markSymbol } from "../lists/SelectionMark";
import type { TrailingButton } from "../lists/RowContent";
import { leadingView } from "../lists/rowParts";
import type { Theme } from "../theme/theme";
import { nativeFont } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import {
  markColor,
  rowSpoken,
  titleColor,
  type NativeRowProps,
} from "./contentRow";
import { useFormSurface } from "./level";

/**
 * The row's own button (Revoke, Clear): Liquid Glass like every button the
 * app draws on iOS (§0 R-3), small, red when it loses something, with the
 * 44 pt touch area the capsule alone would not give.
 */
function EndButton(props: r<{ button: TrailingButton; theme: Theme }>) {
  const { button, theme } = props;
  const off = button.disabled === true || button.busy === true;
  return (
    <Button
      label={button.label}
      {...(button.tone === "destructive"
        ? { role: "destructive" as const }
        : {})}
      onPress={button.onPress}
      modifiers={[
        buttonStyle("glass"),
        controlSize("small"),
        disabledModifier(off),
        accessibilityLabel(button.accessibilityLabel ?? button.label),
        ...iosHitArea(theme.size.hit, button.onPress, !off),
      ]}
    />
  );
}

/** What leads the row: a symbol in the fixed column, at the title's style, in the label colour; else the hosted avatar, tile or logo. */
function Leading(props: r<{ row: NativeRowProps; theme: Theme }>) {
  const { row, theme } = props;
  const leading = row.leading;
  if (leading === undefined) return null;
  if (leading.kind === "icon")
    return (
      <Image
        systemName={ICONS[leading.icon].ios}
        modifiers={[
          font(nativeFont("rowTitle", "ios")),
          foregroundStyle(theme.color.text.primary),
          frame({ width: theme.size.tile.row }),
        ]}
      />
    );
  return <RNHostView matchContents>{leadingView(leading, "list")}</RNHostView>;
}

/** The choice's mark (§0 R-5): an SF Symbol radio, or the round check, leading the row. */
function Mark(props: r<{ row: NativeRowProps; theme: Theme }>) {
  const { row, theme } = props;
  if (row.selection === undefined) return null;
  const { kind, selected } = row.selection;
  return (
    <Image
      systemName={ICONS[markSymbol(theme, kind, selected)].ios}
      modifiers={[
        font(nativeFont("rowTitle", "ios")),
        foregroundStyle(markColor(theme, selected, row.disabled === true)),
      ]}
    />
  );
}

/** The title over its subtitle. */
function Words(props: r<{ row: NativeRowProps; theme: Theme }>) {
  const { row, theme } = props;
  return (
    <VStack alignment="leading" spacing={theme.spacing[0.5]}>
      <Text
        modifiers={[
          font(nativeFont("rowTitle", "ios")),
          foregroundStyle(titleColor(theme, row)),
        ]}
      >
        {row.title}
      </Text>
      {row.subtitle !== undefined && (
        <Text
          modifiers={[
            font(nativeFont("supporting", "ios")),
            foregroundStyle(theme.color.text.secondary),
          ]}
        >
          {row.subtitle}
        </Text>
      )}
    </VStack>
  );
}

/** What trails the row: its value, a spinner, the disclosure chevron, or its button. */
function Trailing(props: r<{ row: NativeRowProps; theme: Theme }>) {
  const { row, theme } = props;
  const trailing = row.trailing;
  return (
    <>
      {trailing?.kind === "value" && (
        <Text
          modifiers={[
            font(nativeFont("rowTitle", "ios")),
            foregroundStyle(theme.color.text.secondary),
          ]}
        >
          {trailing.value}
        </Text>
      )}
      {row.busy === true && (
        <ProgressView modifiers={[progressViewStyle("circular")]} />
      )}
      {trailing?.kind === "chevron" && (
        <Image
          systemName={ICONS.forward.ios}
          modifiers={[
            font(nativeFont("caption", "ios", { strong: true })),
            foregroundStyle(theme.color.text.tertiary),
          ]}
        />
      )}
      {trailing?.kind === "button" && (
        <EndButton button={trailing} theme={theme} />
      )}
    </>
  );
}

/** The row's line: mark, leading, words, then what trails it; a count is the list's own badge. */
function Content(props: r<{ row: NativeRowProps; theme: Theme }>) {
  const { row, theme } = props;
  const count = row.trailing?.kind === "badge" ? row.trailing.count : 0;
  return (
    <HStack
      spacing={theme.layout.rowLeadingGap}
      modifiers={[
        contentShape(shapes.rectangle()),
        ...(count > 0 ? [badge(String(count))] : []),
      ]}
    >
      <Mark row={row} theme={theme} />
      <Leading row={row} theme={theme} />
      <Words row={row} theme={theme} />
      <Spacer />
      <Trailing row={row} theme={theme} />
    </HStack>
  );
}

/**
 * The row's own modifiers: its group's raised fill (§0 R-1, R-2), its words
 * for VoiceOver (unless its own button is its action, which keeps its
 * label), its chosen state and its appearance.
 */
function rowModifiers(
  fill: r<ColorValue>,
  row: r<NativeRowProps>,
): ModifierConfig[] {
  const ownButton =
    row.onPress === undefined && row.trailing?.kind === "button";
  return [
    listRowBackground(fill),
    ...(ownButton ? [] : [accessibilityLabel(rowSpoken(row))]),
    ...(row.selection?.selected === true
      ? [accessibilityAddTraits(["isSelected"])]
      : []),
    ...(row.onAppear === undefined ? [] : [onAppear(row.onAppear)]),
  ];
}

/** A switch row: SwiftUI's `Toggle` with the row's content as its label, in the system green (C135). */
function SwitchRow(
  props: r<{ row: NativeRowProps; theme: Theme; fill: ColorValue }>,
) {
  const { row, theme } = props;
  if (row.trailing?.kind !== "switch") return null;
  const { value, onChange } = row.trailing;
  return (
    <Toggle
      isOn={value}
      onIsOnChange={onChange}
      modifiers={[
        listRowBackground(props.fill),
        disabledModifier(
          row.disabled === true || row.trailing.disabled === true,
        ),
      ]}
    >
      <HStack spacing={theme.layout.rowLeadingGap}>
        <Leading row={row} theme={theme} />
        <Words row={row} theme={theme} />
      </HStack>
    </Toggle>
  );
}

/**
 * A row of a native form on iOS: a plain SwiftUI button over the row's
 * content in a `Form` section, drawn by the system with its press state, its
 * Dynamic Type and its separators inset to the text. A row with no press is
 * one element for VoiceOver, unless its button is its action.
 */
export function IosContentRow(props: r<NativeRowProps>) {
  const theme = useTheme();
  const { raised } = useFormSurface();
  if (props.trailing?.kind === "switch")
    return <SwitchRow row={props} theme={theme} fill={raised} />;
  const modifiers = rowModifiers(raised, props);
  if (props.onPress === undefined)
    return (
      <HStack
        modifiers={[
          ...(props.trailing?.kind === "button"
            ? []
            : [accessibilityElement("combine")]),
          ...modifiers,
        ]}
      >
        <Content row={props} theme={theme} />
      </HStack>
    );
  return (
    <Button
      onPress={props.onPress}
      modifiers={[
        buttonStyle("plain"),
        disabledModifier(props.disabled === true || props.busy === true),
        ...modifiers,
      ]}
    >
      <Content row={props} theme={theme} />
    </Button>
  );
}
