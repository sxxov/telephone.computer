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
  SwipeActions,
} from "@expo/ui/swift-ui";
import {
  accessibilityAddTraits,
  accessibilityElement,
  accessibilityLabel,
  badge,
  buttonStyle,
  contentShape,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  listRowBackground,
  onAppear,
  opacity,
  progressViewStyle,
  shapes,
  tint,
  truncationMode,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import { ICONS } from "../../icons";
import { markSymbol } from "../SelectionMark";
import { leadingView } from "../rowParts";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { SwiftButtonPart } from "../../controls/native/ButtonIos";
import {
  markColor,
  progressDone,
  rowButtonLook,
  rowSpoken,
  titleColor,
  type NativeRowProps,
} from "./contentRow";
import { useLeadingColumn } from "./leadingColumn";
import { useFormSurface } from "./level";
import type { RowSwipeAction } from "../FormRow";

/**
 * What leads the row, in the leading column its group shares (AD0-74): a
 * symbol at the title's style in the label colour, else the hosted avatar,
 * tile or logo, centred in the column, which is the list avatar's width on
 * iOS in every group that has one (AD1-11); a row with nothing to lead keeps
 * the column empty, so every title of a group, and of the screen, starts on
 * one edge. A row that is off dims its picture.
 */
function Leading(props: r<{ row: NativeRowProps; theme: Theme }>) {
  const { row, theme } = props;
  const column = useLeadingColumn();
  const leading = row.leading;
  if (column === "none" && leading === undefined) return null;
  // One column on iOS whatever leads the group: the avatar's width, so every title and separator of a screen starts on one edge (AD1-11).
  const width = theme.size.avatar.list;
  const dim =
    row.disabled === true ? [opacity(theme.state.disabledOpacity)] : [];
  // A choice with nothing to lead ("Select all chats") has its title right after its mark, not a hole where an avatar would be (AD1-24).
  if (leading === undefined && row.selection !== undefined) return null;
  if (leading === undefined)
    return (
      <HStack modifiers={[frame({ width })]}>
        <Spacer />
      </HStack>
    );
  if (leading.kind === "icon")
    return (
      <Image
        systemName={ICONS[leading.icon].ios}
        modifiers={[
          font(nativeFont("rowTitle", "ios")),
          foregroundStyle(theme.color.text.primary),
          frame({ width }),
          ...dim,
        ]}
      />
    );
  return (
    <HStack modifiers={[frame({ width }), ...dim]}>
      <RNHostView matchContents>{leadingView(leading, "list")}</RNHostView>
    </HStack>
  );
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
          ...(row.lines === 1 ? [lineLimit(1), truncationMode("tail")] : []),
        ]}
      >
        {row.title}
      </Text>
      {row.subtitle !== undefined && (
        <Text
          modifiers={[
            font(nativeFont("supporting", "ios")),
            foregroundStyle(
              row.disabled === true
                ? theme.color.text.disabled
                : theme.color.text.secondary,
            ),
          ]}
        >
          {row.subtitle}
        </Text>
      )}
    </VStack>
  );
}

/** What trails the row: its value, a spinner or bar, the disclosure chevron, or its button. */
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
      {trailing?.kind === "progress" && !progressDone(trailing.value) && (
        <ProgressView
          {...(trailing.value === null ? {} : { value: trailing.value })}
          modifiers={[
            progressViewStyle("linear"),
            tint(theme.color.accent.fill),
            frame({ width: theme.size.control.progress }),
          ]}
        />
      )}
      {(trailing?.kind === "chevron" ||
        (trailing?.kind === "value" && trailing.chevron === true)) && (
        <Image
          systemName={ICONS.forward.ios}
          modifiers={[
            font(nativeFont("caption", "ios", { strong: true })),
            foregroundStyle(theme.color.text.tertiary),
          ]}
        />
      )}
      {trailing?.kind === "button" && (
        // The kit's small button (UL-11): Liquid Glass (§0 R-3), its glyph before its words, red for a loss.
        <SwiftButtonPart look={rowButtonLook(trailing)} />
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

/** The swipe's buttons from the trailing edge: the destructive one first, the one a full swipe runs. */
function swipeButtons(actions: readonly r<RowSwipeAction>[]) {
  const ordered = [
    ...actions.filter((action) => action.tone === "destructive"),
    ...actions.filter((action) => action.tone !== "destructive"),
  ];
  return ordered.map((action: r<RowSwipeAction>) => (
    <Button
      key={action.label}
      label={action.label}
      {...(action.tone === "destructive"
        ? { role: "destructive" as const }
        : {})}
      onPress={action.onPress}
    />
  ));
}

/** The row's own element: a switch, information, or a plain button over its content. */
function RowBody(props: r<NativeRowProps>) {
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

/**
 * A row of a native form on iOS: a plain SwiftUI button over the row's
 * content in a `Form` section, drawn by the system with its press state, its
 * Dynamic Type and its separators inset to the text. A row with no press is
 * one element for VoiceOver, unless its button is its action. Its swipe
 * actions are the system's, from the trailing edge.
 */
export function IosContentRow(props: r<NativeRowProps>) {
  if (props.swipe === undefined || props.swipe.length === 0)
    return <RowBody {...props} />;
  return (
    <SwipeActions>
      <RowBody {...props} />
      <SwipeActions.Actions edge="trailing">
        {swipeButtons(props.swipe)}
      </SwipeActions.Actions>
    </SwipeActions>
  );
}
