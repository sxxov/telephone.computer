import {
  Box,
  Checkbox,
  CircularProgressIndicator,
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
  clickable,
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
import { Pending } from "../../feedback/pending";
import { tieLines } from "../../../lib/tie";
import { useNativeSymbol } from "../../symbols";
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
      {leadingView(leading, "list", { circled: true })}
    </RNHostView>
  );
}

/**
 * The choice's mark leads the row (§0 R-5, R-12): Material's `RadioButton`
 * or `Checkbox`, drawn only; the row is the control.
 */
function markOf(row: r<NativeRowProps>, theme: r<Theme>): ReactElement | null {
  if (row.selection === undefined) return null;
  if (row.selection.pending === true)
    return (
      <RNHostView matchContents>
        <Pending.Mark />
      </RNHostView>
    );
  const colors = choiceColors(theme);
  if (row.selection.kind === "multi")
    return (
      <Checkbox
        value={row.selection.selected}
        enabled={row.disabled !== true}
        colors={{
          checkedColor: colors.selected,
          checkmarkColor: androidColor(theme.color.text.onAccent),
          uncheckedColor: colors.unselected,
        }}
      />
    );
  return (
    <RadioButton
      selected={row.selection.selected}
      enabled={row.disabled !== true}
      colors={{
        selectedColor: colors.selected,
        unselectedColor: colors.unselected,
      }}
    />
  );
}

/** A value at the row's end, before M3's chevron when the row opens a page. */
function valueOf(
  trailing: r<{ value: string; chevron?: boolean }>,
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
): ReactElement {
  if (trailing.chevron !== true || chevron === null)
    return <ComposeText>{trailing.value}</ComposeText>;
  return (
    <Row
      verticalAlignment="center"
      horizontalArrangement={{ spacedBy: theme.spacing[2] }}
    >
      <ComposeText>{trailing.value}</ComposeText>
      {chevron}
    </Row>
  );
}

/** A subtitle still on its way (C146): its ink bar beside the unseen words that set the line's height. */
function pendingSubtitle(): ReactElement {
  return (
    <Box contentAlignment="centerStart">
      <ComposeText
        style={nativeFont("supporting", "android")}
        modifiers={[alpha(0)]}
      >
        {"\u00A0"}
      </ComposeText>
      <RNHostView matchContents>
        <Pending.Subtitle />
      </RNHostView>
    </Box>
  );
}

/** A value still on its way (C146): its ink bar at the value's size, before M3's chevron when the row opens a page. */
function pendingOf(
  trailing: r<{ chars: number; chevron?: boolean }>,
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
): ReactElement {
  // The words' own line sets the height: an unseen no-break space, the bar beside it.
  const bar = (
    <Box contentAlignment="centerEnd">
      <ComposeText modifiers={[alpha(0)]}>{"\u00A0"}</ComposeText>
      <RNHostView matchContents>
        <Pending.Value chars={trailing.chars} />
      </RNHostView>
    </Box>
  );
  if (trailing.chevron !== true || chevron === null) return bar;
  return (
    <Row
      verticalAlignment="center"
      horizontalArrangement={{ spacedBy: theme.spacing[2] }}
    >
      {bar}
      {chevron}
    </Row>
  );
}

/** M3's linear bar at the row's end: a share done, or moving while it cannot be told (`null`). */
function progressOf(value: number | null, theme: r<Theme>): ReactElement {
  return (
    <LinearProgressIndicator
      {...(value === null ? {} : { progress: value })}
      color={androidColor(theme.color.accent.fill)}
      trackColor={androidColor(theme.color.surface.screen.inset)}
      modifiers={[width(theme.size.control.progress)]}
    />
  );
}

/** What trails the row: a value, a count, a spinner or bar, M3's chevron, its button or a switch. */
function trailingOf(
  row: r<NativeRowProps>,
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
): ReactElement | null {
  const trailing = row.trailing;
  if (row.busy === true)
    return (
      <CircularProgressIndicator
        color={androidColor(theme.color.text.primary)}
      />
    );
  switch (trailing?.kind) {
    case undefined:
      return null;
    case "value":
      return valueOf(trailing, theme, chevron);
    case "pending":
      return pendingOf(trailing, theme, chevron);
    case "badge":
      return (
        <RNHostView matchContents>
          <Badge count={trailing.count} />
        </RNHostView>
      );
    case "chevron":
      return chevron;
    case "progress":
      return progressDone(trailing.value)
        ? null
        : progressOf(trailing.value, theme);
    case "button":
      // The kit's small button (UL-11): M3 Expressive's tonal button, its glyph before its words, red for a loss.
      return row.placeholderFrame === undefined ? (
        <ComposeButtonPart look={rowButtonLook(trailing)} />
      ) : (
        // A placeholder's button reports its drawn size, which its skeleton's pill takes.
        <Box modifiers={[onSizeChanged(row.placeholderFrame)]}>
          <ComposeButtonPart look={rowButtonLook(trailing)} />
        </Box>
      );
    case "switch":
      return (
        <Switch
          value={trailing.value}
          enabled={row.disabled !== true && trailing.disabled !== true}
        />
      );
  }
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
  const leading = leadingOf(props, theme, useLeadingColumn());
  const trailing = trailingOf(
    props,
    theme,
    chevron.android === null ? (
      // The chevron is drawn to an image a moment after the row: its slot is part of the first paint, so the row's value never moves left when it arrives.
      <Row modifiers={[size(chevron.size, chevron.size)]}>{null}</Row>
    ) : (
      <ComposeIcon source={chevron.android} size={chevron.size} />
    ),
  );
  return (
    <ListItem
      colors={{
        containerColor: "transparent",
        contentColor: androidColor(titleColor(theme, props)),
        supportingContentColor: androidColor(
          props.disabled === true
            ? theme.color.text.disabled
            : theme.color.text.secondary,
        ),
        trailingContentColor: androidColor(theme.color.text.secondary),
      }}
      modifiers={[
        ...pressOf(props),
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
      {props.subtitle !== undefined && (
        <ListItem.SupportingContent>
          <ComposeText style={nativeFont("supporting", "android")}>
            {tieLines(props.subtitle)}
          </ComposeText>
        </ListItem.SupportingContent>
      )}
      {props.subtitle === undefined && props.subtitlePending === true && (
        // Its words are on their way: a line of ink at the line's final height, so the row is its final height (C146).
        <ListItem.SupportingContent>
          {pendingSubtitle()}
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
