import {
  Button,
  HStack,
  Image,
  RNHostView,
  Spacer,
  Text,
  Toggle,
  VStack,
  SwipeActions,
  ZStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityAddTraits,
  accessibilityElement,
  accessibilityHidden,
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
  shapes,
  truncationMode,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import { ICONS } from "../../icons";
import { markSymbol } from "../SelectionMark";
import { leadingView } from "../rowParts";
import { tieLines } from "../../../lib/tie";
import { symbolFont } from "../../symbols";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import {
  markColor,
  rowSpoken,
  titleColor,
  titleParts,
  type NativeRowProps,
} from "./contentRow";
import { ArrivalInk, useArrival, wordsFade } from "../../feedback/arrival";
import { Pending } from "../../feedback/pending";
import { Trailing } from "./rowTrailingIos";
import { useTrailingUnder } from "./trailingUnder";
import { useLeadingColumn } from "./leadingColumn";
import { useGroupSurface } from "./groupSurface";
import { useFormSurface } from "./level";
import { useWholePixels } from "./wholePixels";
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
  const surface = useGroupSurface();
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
          symbolFont("rowTitle"),
          foregroundStyle(theme.color.text.primary),
          frame({ width }),
          ...dim,
        ]}
      />
    );
  return (
    <HStack modifiers={[frame({ width }), ...dim]}>
      <RNHostView matchContents>
        {/* A tile takes its group's leading column: an avatar's disc where the rows lead with avatars (Members), the glyph column's own disc in a glyph list. */}
        {leadingView(leading, "list", { wide: column === "wide", surface })}
      </RNHostView>
    </HStack>
  );
}

/** The choice's mark (§0 R-5): an SF Symbol radio, or the round check, leading the row. */
function Mark(props: r<{ row: NativeRowProps; theme: Theme }>) {
  const { row, theme } = props;
  if (row.selection === undefined) return null;
  const { kind, selected } = row.selection;
  if (row.selection.pending === true)
    return (
      <RNHostView matchContents>
        <Pending.Mark />
      </RNHostView>
    );
  return (
    <Image
      systemName={ICONS[markSymbol(theme, kind, selected)].ios}
      modifiers={[
        symbolFont("rowTitle"),
        foregroundStyle(markColor(theme, selected, row.disabled === true)),
      ]}
    />
  );
}

/** The row's second line: its words, or while they are on their way a line of ink at their final height that cross-fades into them (C146). */
function Subtitle(props: r<{ row: NativeRowProps; theme: Theme }>) {
  const { row, theme } = props;
  const arrival = useArrival(
    row.subtitle === undefined && row.subtitlePending === true,
  );
  if (
    row.subtitle === undefined &&
    row.subtitlePending !== true &&
    arrival.plain
  )
    return null;
  const words = (
    <Text
      modifiers={[
        font(nativeFont("supporting", "ios")),
        foregroundStyle(
          row.disabled === true
            ? theme.color.text.disabled
            : theme.color.text.secondary,
        ),
        ...wordsFade(arrival),
      ]}
    >
      {row.subtitle === undefined ? "\u00A0" : tieLines(row.subtitle)}
    </Text>
  );
  if (arrival.plain) return words;
  return (
    <ZStack alignment="leading">
      {words}
      {arrival.inked && (
        <RNHostView matchContents>
          <ArrivalInk fade={arrival.fade}>
            <Pending.Subtitle />
          </ArrivalInk>
        </RNHostView>
      )}
    </ZStack>
  );
}

/** The title over its subtitle. */
function Words(
  props: r<{ row: NativeRowProps; theme: Theme; fullWidth?: boolean }>,
) {
  const { row, theme } = props;
  const parts = titleParts(row);
  return (
    <VStack
      alignment="leading"
      spacing={theme.spacing[0.5]}
      // A row with nothing on its right gives its words the whole column, so a caption never breaks short of it.
      {...(props.fullWidth === true
        ? { modifiers: [frame({ maxWidth: Infinity, alignment: "leading" })] }
        : {})}
    >
      <Text
        modifiers={[
          font(nativeFont("rowTitle", "ios")),
          foregroundStyle(titleColor(theme, row)),
          ...(row.lines === 1 ? [lineLimit(1), truncationMode("tail")] : []),
        ]}
      >
        {parts.words}
        {parts.note === null ? null : (
          <Text modifiers={[foregroundStyle(theme.color.text.secondary)]}>
            {` ${parts.note}`}
          </Text>
        )}
      </Text>
      <Subtitle row={row} theme={theme} />
    </VStack>
  );
}

/**
 * The row's line: mark, leading, words, then what trails it; a count is the
 * list's own badge. From large text a value, bar or button goes under the
 * words at its own width (AD2-11), so the title keeps the row's width and a
 * button keeps its words whole; the chevron and a spinner stay at the end.
 */
function Content(props: r<{ row: NativeRowProps; theme: Theme }>) {
  const { row, theme } = props;
  const count = row.trailing?.kind === "badge" ? row.trailing.count : 0;
  const under = useTrailingUnder(row);
  const whole = useWholePixels();
  // Nothing on the row's right: no spacer and no trailing slot take any of its width from the words.
  const bare = row.trailing === undefined && row.busy !== true && count === 0;
  // A button at the end is as wide as its words: the title takes the rest of the line, so it breaks only when it must (the failure row's "Could not read devices.").
  const buttonEnd = row.trailing?.kind === "button" && !under;
  return (
    <HStack
      spacing={theme.layout.rowLeadingGap}
      modifiers={[
        ...whole,
        ...(row.minHeight === undefined
          ? []
          : [frame({ minHeight: row.minHeight })]),
        contentShape(shapes.rectangle()),
        ...(count > 0 ? [badge(String(count))] : []),
      ]}
    >
      <Mark row={row} theme={theme} />
      <Leading row={row} theme={theme} />
      {under ? (
        <VStack alignment="leading" spacing={theme.spacing[1]}>
          <Words row={row} theme={theme} />
          <Trailing row={row} theme={theme} part="under" />
        </VStack>
      ) : (
        <Words row={row} theme={theme} fullWidth={bare || buttonEnd} />
      )}
      {bare || buttonEnd ? null : <Spacer />}
      {bare ? null : (
        <Trailing row={row} theme={theme} part={under ? "end" : "all"} />
      )}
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
    ...(row.placeholder === true
      ? [accessibilityHidden(true)]
      : ownButton
        ? []
        : [accessibilityLabel(rowSpoken(row))]),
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
  const whole = useWholePixels();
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
      <HStack spacing={theme.layout.rowLeadingGap} modifiers={whole}>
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

const NOTHING = () => undefined;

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
      // A choice whose state is still being read takes no press, and is not dimmed for it (`RowSelection.pending`).
      onPress={props.selection?.pending === true ? NOTHING : props.onPress}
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
