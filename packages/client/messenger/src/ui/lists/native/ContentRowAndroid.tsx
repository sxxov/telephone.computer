import {
  AnimatedVisibility,
  Box,
  Checkbox,
  Column,
  EnterTransition,
  ExitTransition,
  LoadingIndicator,
  Icon as ComposeIcon,
  LinearProgressIndicator,
  ListItem,
  RadioButton,
  RNHostView,
  Row,
  Switch,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  alpha,
  background,
  clickable,
  clip,
  Shapes,
  defaultMinSize,
  onSizeChanged,
  selectable,
  semantics,
  size,
  toggleable,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import type { ReactElement } from "react";
import { androidColor } from "../../primitives/nativeModifiers";
import { Badge } from "../../identity/Badge";
import { leadingView } from "../rowParts";
import { ArrivingSlot } from "./arrivingSlot";
import { Pending, useSubtitleBox } from "../../feedback/pending";
import { useLoaderVisible } from "../../feedback/useLoaderVisible";
import { tieLines } from "../../../lib/tie";
import { useNativeSymbol } from "../../symbols";
import type { SurfaceInfo } from "../../primitives/surfaceContext";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { ComposeButtonPart } from "../../controls/native/ButtonAndroid";
import {
  markColor,
  progressDone,
  rowButtonLook,
  rowSpoken,
  titleColor,
  titleParts,
  type NativeRowProps,
} from "./contentRow";
import { useLeadingColumn, type LeadingColumn } from "./leadingColumn";
import { useTrailingUnder } from "./trailingUnder";
import {
  pendingSubtitle,
  trailingKindOf,
  trailingOf,
} from "./rowTrailingAndroid";
import { useGroupSurface } from "./groupSurface";

/** The colours of a choice control: the accent when chosen, the secondary tone when not. */
function choiceColors(theme: r<Theme>) {
  return {
    selected: androidColor(markColor(theme, true, false)),
    unselected: androidColor(markColor(theme, false, false)),
  };
}

/**
 * What leads the row, hosted: an avatar, a logo, or a symbol in its 40 dp
 * circle (ui.md 1.10), all one width; a row with nothing to lead in a group
 * whose other rows lead keeps that column empty, so its title starts on the
 * others' edge (AD0-74), unless it is a choice, whose title follows its mark
 * (AD1-24). A row that is off dims its picture (AD0-114).
 */
function leadingOf(
  row: r<NativeRowProps>,
  theme: r<Theme>,
  column: LeadingColumn,
  surface: r<SurfaceInfo>,
): ReactElement | null {
  const leading = row.leading;
  // A choice with nothing to lead ("Select all chats") has its title right after its mark, not a hole where an avatar would be (AD1-24).
  if (leading === undefined)
    return column === "none" || row.selection !== undefined ? null : (
      <Row modifiers={[size(theme.size.avatar.list, theme.size.avatar.list)]}>
        {null}
      </Row>
    );
  return (
    <RNHostView
      matchContents
      modifiers={
        row.disabled === true ? [alpha(theme.state.disabledOpacity)] : []
      }
    >
      {leadingView(leading, "list", { circled: true, surface })}
    </RNHostView>
  );
}

/** What leads the row, drawn on the group's card (`groupSurface`). */
function useLeading(row: r<NativeRowProps>, theme: r<Theme>) {
  return leadingOf(row, theme, useLeadingColumn(), useGroupSurface());
}

/**
 * The choice's mark leads the row (§0 R-5, R-12): Material's `RadioButton`
 * or `Checkbox`, drawn only; the row is the control.
 */
function markOf(row: r<NativeRowProps>, theme: r<Theme>): ReactElement | null {
  if (row.selection === undefined) return null;
  const selection = row.selection;
  const colors = choiceColors(theme);
  // The mark still being read is its ink, which cross-fades into the radio or checkbox when it is known.
  return (
    <ArrivingSlot
      pending={selection.pending === true}
      ink={() => (
        <RNHostView matchContents>
          <Pending.Mark />
        </RNHostView>
      )}
      words={() =>
        selection.kind === "multi" ? (
          <Checkbox
            value={selection.selected}
            enabled={row.disabled !== true}
            colors={{
              checkedColor: colors.selected,
              checkmarkColor: androidColor(theme.color.text.onAccent),
              uncheckedColor: colors.unselected,
            }}
          />
        ) : (
          <RadioButton
            selected={selection.selected}
            enabled={row.disabled !== true}
            colors={{
              selectedColor: colors.selected,
              unselectedColor: colors.unselected,
            }}
          />
        )
      }
      align="center"
    />
  );
}

/** The row's press: a radio or checkbox for a choice, a switch for a switch row, else a click; none when it is off. */
function pressOf(row: r<NativeRowProps>) {
  const trailing = row.trailing;
  if (
    row.disabled === true ||
    row.busy === true ||
    row.selection?.pending === true
  )
    return [];
  if (trailing?.kind === "switch") {
    if (trailing.disabled === true) return [];
    const { value, onChange } = trailing;
    return [toggleable(value, () => onChange(!value), { role: "switch" })];
  }
  if (row.onPress === undefined) return [];
  if (row.selection !== undefined)
    return [
      selectable(
        row.selection.selected,
        row.onPress,
        row.selection.kind === "single" ? "radioButton" : "checkbox",
      ),
    ];
  return [clickable(row.onPress)];
}

/** The leading slot: the choice's mark and what leads the row, side by side. */
function LeadingSlot(
  props: r<{
    mark: ReactElement | null;
    leading: ReactElement | null;
    gap: number;
  }>,
) {
  if (props.mark === null) return props.leading;
  if (props.leading === null) return props.mark;
  return (
    <Row
      verticalAlignment="center"
      horizontalArrangement={{ spacedBy: props.gap }}
    >
      {props.mark}
      {props.leading}
    </Row>
  );
}

/** The row's least height, when it has one (a row that takes a placeholder's place is as tall as it was). */
const leastHeight = (minHeight: number | undefined) =>
  minHeight === undefined ? [] : [defaultMinSize({ minHeight })];

/** The subtitle's line, or its ink while it is on its way: a line of ink at the line's final height (C146) that cross-fades into the words. */
function subtitleOf(row: r<NativeRowProps>): ReactElement | null {
  if (row.subtitle === undefined && row.subtitlePending !== true) return null;
  return (
    <ArrivingSlot
      pending={row.subtitle === undefined}
      ink={pendingSubtitle}
      words={() =>
        row.subtitle === undefined ? null : (
          <ComposeText style={nativeFont("supporting", "android")}>
            {tieLines(row.subtitle)}
          </ComposeText>
        )
      }
    />
  );
}

/** The row's colours: the title's, the secondary tone for its supporting line (the disabled label when it is off). */
function rowColors(theme: r<Theme>, props: r<NativeRowProps>) {
  return {
    containerColor: "transparent",
    contentColor: androidColor(titleColor(theme, props)),
    supportingContentColor: androidColor(
      props.disabled === true
        ? theme.color.text.disabled
        : theme.color.text.secondary,
    ),
    trailingContentColor: androidColor(theme.color.text.secondary),
  };
}

/**
 * A row of a native form on Android: Material 3's `ListItem` on the
 * transparent container its section's segment gives it, drawn by Compose
 * with its ripple, its 56 and 72 dp heights and its type. The whole row is
 * the control (a click, a radio, a checkbox or a switch), so TalkBack reads
 * its words with its state.
 */
export function AndroidContentRow(props: r<NativeRowProps>) {
  const theme = useTheme();
  const chevron = useNativeSymbol("forward", "row", "secondary");
  const mark = markOf(props, theme);
  const words = titleParts(props);
  const leading = useLeading(props, theme);
  const under = useTrailingUnder(props);
  const end = (
    // The chevron's slot is the glyph's own box whether or not its image has loaded: the icon takes no room until its image is
    // drawn (it came a frame after its row and pushed the value 32 dp left), so its box is reserved in the row's first layout.
    <Row modifiers={[size(chevron.size, chevron.size)]}>
      {chevron.android === null ? null : (
        <ComposeIcon source={chevron.android} size={chevron.size} />
      )}
    </Row>
  );
  const trailing = trailingOf(props, theme, end, under);
  const underPart = under ? trailingKindOf(props, theme, end) : null;
  const subtitle = subtitleOf(props);
  return (
    <ListItem
      colors={rowColors(theme, props)}
      modifiers={[
        ...pressOf(props),
        ...leastHeight(props.minHeight),
        semantics({ contentDescription: rowSpoken(props) }),
      ]}
    >
      <ListItem.HeadlineContent>
        <ComposeText
          // A text with a note inside it is sent as spans and one without as plain text, and `@expo/ui` clears the field a text no longer
          // sends: the native view takes `text` as non-null, rejects the clearing ("Cannot set prop 'text'", a red dev error, and in a
          // release build the stale words) when a push name arrives beside a number. Each form is its own view, so none is ever switched.
          key={words.note === null ? "words" : "words-and-note"}
          style={nativeFont("rowTitle", "android")}
          {...(props.lines === 1
            ? { maxLines: 1, overflow: "ellipsis" as const }
            : {})}
        >
          {words.words}
          {words.note === null ? null : (
            <ComposeText color={androidColor(theme.color.text.secondary)}>
              {` ${words.note}`}
            </ComposeText>
          )}
        </ComposeText>
      </ListItem.HeadlineContent>
      {(subtitle !== null || underPart !== null) && (
        <ListItem.SupportingContent>
          {underPart === null ? (
            subtitle
          ) : (
            // A value, bar or button under the words, at its own width and a small gap below them (LT-2; iOS's stack).
            <Column
              verticalArrangement={{ spacedBy: theme.spacing[1] }}
              horizontalAlignment="start"
            >
              {subtitle}
              {underPart}
            </Column>
          )}
        </ListItem.SupportingContent>
      )}
      {(mark !== null || leading !== null) && (
        <ListItem.LeadingContent>
          <LeadingSlot
            mark={mark}
            leading={leading}
            gap={theme.layout.rowLeadingGap}
          />
        </ListItem.LeadingContent>
      )}
      {trailing !== null && (
        <ListItem.TrailingContent>{trailing}</ListItem.TrailingContent>
      )}
    </ListItem>
  );
}
